// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DossierError, readDossierFile, reviewBytes } from '../src/core/intake-file.mjs'

const file = path => fileURLToPath(new URL('../' + path, import.meta.url))
const path = file('templates/example.xlsx')
const bytes = readFileSync(path)
const expected = readDossierFile(file('src/providers/dossier-example.json'))

// Mutate XML in the published example, in memory. Keep zip parsing independent
// of the reader, and preserve the rest of the original package in each case.
function cases() {
  const python = process.env.TSI_INTAKE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const fixture = `
import base64, io, json, sys, zipfile, xml.etree.ElementTree as ET
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as source:
    parts = {name: source.read(name) for name in source.namelist()}
out = {}
def emit(name, path, value):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for key, data in {**parts, path: value}.items():
            z.writestr(key, data)
    out[name] = base64.b64encode(buf.getvalue()).decode()
def change(name, target, mutate):
    path = "xl/worksheets/sheet%d.xml" % target if isinstance(target, int) else target
    root = ET.fromstring(parts[path])
    mutate(root)
    emit(name, path, ET.tostring(root, encoding="utf-8"))
ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
def cell(root, key):
    return root.find(".//" + ns + "c[@r='" + key + "']")
def put(root, key, text, kind="str"):
    c = cell(root, key)
    c.clear()
    c.attrib.update(r=key, t=kind)
    ET.SubElement(c, ns+"v").text = text
def add(root, tag):
    ET.SubElement(cell(root, "C6"), ns+tag).text = "HIDE99"
def inline(root):
    c = cell(root, "C6")
    c.clear()
    c.attrib.update(r="C6", t="inlineStr")
    ET.SubElement(ET.SubElement(c, ns+"is"), ns+"t").text = "E1"
def gap(root, invalid=False):
    for row in reversed(root.findall(".//"+ns+"row")):
        n = int(row.get("r"))
        if n >= 7:
            row.set("r", str(n+1))
            for c in row.findall(ns+"c"):
                c.set("r", c.get("r")[0]+str(n+1))
    if invalid:
        put(root, "C8", "HIDE99")
emit("macro", "xl/vbaProject.bin", b"HIDE99")
emit("path", "../HIDE99.xml", b"HIDE99")
change("external", "_rels/.rels", lambda r: r[0].attrib.update(TargetMode="External", Target="HIDE99"))
change("formula", 2, lambda r: add(r, "f"))
change("inline", 2, inline)
change("header", 2, lambda r: put(r, "C5", "HIDE99"))
change("emptyHeader", 2, lambda r: put(r, "C5", ""))
change("badRef", 2, lambda r: cell(r, "B6").set("r","B9"))
change("duplicate", 2, lambda r: cell(r, "C6").set("r","B6"))
change("twoValues", 2, lambda r: add(r, "v"))
change("badType", 2, lambda r: put(r, "B6", "HIDE99", "e"))
change("badNumber", 2, lambda r: put(r, "C6", "E1", "n"))
change("badDate", 2, lambda r: put(r, "C6", "E1", "d"))
change("numericScope", 9, lambda r: put(r, "C6", "123456789012345678901234", "n"))
change("isoDate", 2, lambda r: put(r, "I6", "2026-11-01", "d"))
change("gap", 4, gap)
change("badAfterGap", 4, lambda r: gap(r, True))
for name, serial in [("date", "46327.0"), ("falseLeapDay", "60"), ("time", "46327.5")]:
    change(name, 2, lambda r: put(r, "I6", serial, "n"))
print(json.dumps(out))
`
  const p = spawnSync(python, ['-I', '-B', '-c', fixture], {
    input: bytes, windowsHide: true, maxBuffer: 2 * 1024 * 1024, timeout: 15000
  })
  assert.equal(p.status, 0, p.stderr?.toString() || p.error?.message)
  return Object.fromEntries(Object.entries(JSON.parse(p.stdout)).map(([k, v]) => [k, Buffer.from(v, 'base64')]))
}

test('published XLSX and JSON yield identical normalized records and review, empty template cannot pass', () => {
  assert.deepEqual(readDossierFile(path), expected)
  assert.throws(() => readDossierFile(file('templates/template.xlsx')), /申请.*记录数不足/)
})

test('XLSX parser preserves actual row locations and dates, rejects ambiguous or active content safely', () => {
  const samples = cases()
  for (const key of ['gap', 'date', 'isoDate', 'inline']) {
    assert.deepEqual(reviewBytes(samples[key], 'xlsx'), expected, key)
  }
  samples.damaged = bytes.subarray(0, 500)
  samples.disguised = Buffer.from('HIDE99')
  const errors = {
    damaged: /Excel/, disguised: /Excel/, macro: /宏/, path: /Excel/, external: /外部关系/,
    formula: /公式/, header: /表头/, emptyHeader: /表头/, badRef: /Excel/,
    duplicate: /重复/, badType: /错误值/, badAfterGap: /第8行.*未知来料记录号/,
    badNumber: /数值单元格/, badDate: /日期单元格/, numericScope: /范围摘要应为文本/,
    falseLeapDay: /日期/, time: /时刻/, twoValues: /单元格|重复/
  }
  for (const [key, pattern] of Object.entries(errors)) {
    assert.throws(() => reviewBytes(samples[key], 'xlsx'), error => {
      assert.ok(error instanceof DossierError, key)
      assert.doesNotMatch(error.message, /HIDE99|Traceback|Error:/, key)
      assert.match(error.message, pattern, key)
      return true
    }, key)
  }
})

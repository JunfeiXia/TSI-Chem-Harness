# SPDX-License-Identifier: Apache-2.0
"""Read the bounded, data-only TSI template. No Office process or extraction."""
import datetime
import io
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_INPUT = 4 * 1024 * 1024
MAX_XML = 16 * 1024 * 1024
MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
SCHEMA = json.loads((Path(__file__).resolve().parents[2] / "src/providers/intake.json").read_text("utf8"))


def require(check, message="无效或不支持的 Excel 文件"):
    if not check:
        raise ValueError(message)


def xml(archive, name):
    raw = archive.read(name)
    require(b"\0" not in raw and not re.search(br"<!DOCTYPE|<!ENTITY", raw, re.I))
    return ET.fromstring(raw.decode("utf-8-sig"))


def cell_text(element):
    return "".join(e.text or "" for e in element.findall(MAIN + "t") +
                   element.findall(MAIN + "r/" + MAIN + "t"))


def read_cell(cell, strings):
    kind = cell.get("t", "n")
    values = cell.findall(MAIN + "v")
    inlines = cell.findall(MAIN + "is")
    require(len(values) + len(inlines) <= 1, "单元格存在重复值")
    require(bool(inlines) == (kind == "inlineStr"), "单元格数据类型与内容不符")
    value = cell.findtext(MAIN + "v", "")
    if kind == "s":
        require(value.isdigit() and int(value) < len(strings))
        value = strings[int(value)]
    elif kind == "inlineStr":
        value = cell_text(cell.find(MAIN + "is"))
    else:
        require(kind in ("n", "str", "d"), "不接受错误值或布尔单元格")
        # Check the declared cell type before column validation. Preserve
        # lexical decimals and allow empty styled cells in the template.
        if kind == "n" and value:
            require(re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", value),
                    "数值单元格格式无效")
        if kind == "d" and value:
            require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value), "日期单元格格式无效")
    require(len(value) <= 2048)
    return value, kind


def date_value(serial):
    # Excel's 1900 epoch contains a fictitious February 29.
    require(re.fullmatch(r"[0-9]{1,7}(?:\.0+)?", serial), "请填日期，不含时刻")
    n = int(serial.split(".")[0])
    require(0 < n <= 2958465 and n != 60, "日期序列号无效")
    return (datetime.date(1899, 12, 31) + datetime.timedelta(days=n - (n > 60))).isoformat()


def sheet_values(root, strings, spec):
    title = spec["title"] if spec else "填写说明"
    cols = spec["columns"] if spec else []
    headings = [c["title"] for c in cols]
    cells = {}
    require(root.tag == MAIN + "worksheet" and root.find(MAIN + "sheetData") is not None)
    require(root.find(".//" + MAIN + "f") is None, title + " · 请移除单元格公式")
    require(root.find(MAIN + "hyperlinks") is None, title + " · 不接受超链接")
    for node in root.iter(MAIN + "row"):
        line = int(node.get("r"))
        require(0 < line <= 1024)
        for cell in node.findall(MAIN + "c"):
            match = re.fullmatch(r"([A-Z])([1-9][0-9]{0,3})", cell.get("r", ""))
            require(match and int(match[2]) == line)
            index = ord(match[1]) - ord("B")
            pos = (line, index)
            require(pos not in cells, title + " · 重复单元格")
            value, kind = read_cell(cell, strings)
            if spec and line >= 5 and value:
                require(0 <= index < len(cols), title + " · 表头范围外存在数据")
                if line > 5 and cols[index]["type"] == "scopeKey":
                    require(kind in ("str", "s", "inlineStr"), title + " · 范围摘要应为文本")
                if line > 5 and cols[index]["type"] == "date" and kind == "n":
                    value = date_value(value)
            cells[pos] = value
    if not spec:
        require(cells.get((3, 1)) == SCHEMA["contract"], "模板版本不匹配")
        return
    require([cells.get((5, i)) for i in range(len(cols))] == headings, title + " · 表头或顺序不符")
    output = []
    locations = []
    for line in sorted({n for n, _ in cells if n >= 6}):
        row = {c["key"]: cells.get((line, i)) or None for i, c in enumerate(cols)}
        if any(value is not None for value in row.values()):
            output.append(row)
            locations.append(line)
    return output, locations


def read_workbook(data):
    require(0 < len(data) <= MAX_INPUT and data.startswith(b"PK\x03\x04"))
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        names = {f.filename for f in files}
        require(len(files) == len(names) <= 128 and sum(f.file_size for f in files) <= MAX_XML)
        for f in files:
            name = f.filename
            require(f.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and not f.flag_bits & 1)
            require(not name.startswith("/") and "\\" not in name and ".." not in name.split("/"))
            if f.is_dir():
                continue
            require(name.endswith((".xml", ".rels")) and not name.startswith(
                ("xl/externalLinks/", "xl/embeddings/", "xl/macrosheets/", "xl/queryTables/")),
                "不接受宏、外部数据或嵌入对象")
            if name.endswith(".rels"):
                for rel in xml(archive, name):
                    require(rel.get("TargetMode", "Internal") == "Internal", "不接受外部关系")
        require(not re.search(br"macroEnabled|vbaProject", archive.read("[Content_Types].xml"), re.I))
        book = xml(archive, "xl/workbook.xml")
        props = book.find(MAIN + "workbookPr")
        require(props is None or props.get("date1904", "0") in ("0", "false"), "请用 1900 日期系统")
        for item in book.iter(MAIN + "definedName"):
            require(item.get("name") in ("_xlnm.Print_Area", "_xlnm.Print_Titles", "_xlnm._FilterDatabase"),
                    "不支持自定义名称")
        targets = {}
        for rel in xml(archive, "xl/_rels/workbook.xml.rels"):
            if rel.get("Type", "").endswith("/worksheet"):
                target = rel.get("Target")
                path = posixpath.normpath(posixpath.join("/xl", target)).lstrip("/")
                require(path.startswith("xl/worksheets/") and path in names and rel.get("Id") not in targets)
                targets[rel.get("Id")] = path
        strings = []
        if "xl/sharedStrings.xml" in names:
            strings = [cell_text(e) for e in xml(archive, "xl/sharedStrings.xml").findall(MAIN + "si")]
        expected = {s["title"]: s for s in SCHEMA["sheets"]}
        expected["填写说明"] = None
        tables, locations, used = {}, {}, set()
        for s in book.findall(MAIN + "sheets/" + MAIN + "sheet"):
            title = s.get("name")
            path = targets.get(s.get(RID))
            require(title in expected and path and path not in used and s.get("state", "visible") == "visible",
                    "请保留全部可见的标准工作表")
            used.add(path)
            spec = expected.pop(title)
            rows = sheet_values(xml(archive, path), strings, spec)
            if spec:
                tables[spec["key"]], locations[spec["key"]] = rows
        require(not expected and used == set(targets.values()), "工作表缺失或重复")
        return {"input": {"contract": SCHEMA["contract"], "tables": tables}, "locations": locations}


if __name__ == "__main__":
    try:
        result = read_workbook(sys.stdin.buffer.read(MAX_INPUT + 1))
    except Exception as exc:
        # Neither filenames nor arbitrary cell contents belong in diagnostics.
        message = str(exc) if type(exc) is ValueError and re.fullmatch(r"[\u4e00-\u9fff 0-9·、，Excel]+", str(exc)) else ""
        result = {"error": message or "Excel 标准模板解析失败"}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf8"))

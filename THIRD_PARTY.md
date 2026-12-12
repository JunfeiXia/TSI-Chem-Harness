# 第三方来源与分发范围

本版 npm 包内的实现、说明和演示数据均为本项目原创。包内不附第三方运行时代码、论文、反应记录、评测题、数据库、模型权重或服务凭据。项目许可见 [LICENSE](LICENSE)。

| 对象 | 用途与边界 |
|---|---|
| [DeepSeek Harness 0.2.2-rc.5](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/LICENSE) | MIT。独立安装的可选宿主。按[插件机制](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/cookbook/extension-cookbook.zh.md)编写入口 |
| [Sage-Med-Harness](https://github.com/uni-medical/Sage-Med-Harness/blob/c94f788aa468d8800ab37df259beb53553b7122d/docs/ecosystem-licenses.md) | 参考组件发现和评测方法。各组件权利独立 |
| [FormalGen](https://arxiv.org/abs/2611.41809v1)、[FrontierExperiment](https://blog.deepprinciple.com/introducing-frontierexperiment-zh/) | 参考前后条件核对和分阶段评审的思路。未复制论文、代码或评测集 |
| [ORD Schema](https://github.com/open-reaction-database/ord-schema)、[ORD Data](https://github.com/open-reaction-database/ord-data#license) | 可选读取器与独立数据源。模式代码 Apache-2.0，数据和相关元数据 CC BY-SA 4.0。使用或再发布数据须另行履行[许可条件](https://creativecommons.org/licenses/by-sa/4.0/) |
| [PyArrow](https://arrow.apache.org/docs/python/)、[Protobuf](https://github.com/protocolbuffers/protobuf/blob/main/LICENSE) | 仅供独立 Python 读取器使用，分别采用 Apache-2.0 和 BSD-3-Clause。直接依赖版本见源码仓库的 `tools/ord/requirements.txt`。本项目不捆绑第三方 wheel、间接依赖或数据制品 |
| [RDKit](https://github.com/rdkit/rdkit/blob/master/license.txt) | 主项目 BSD-3-Clause。可选 Python 离线检查读取当前环境内的 RDKit，记录运行版本，npm 包不捆绑该库 |

测试使用外部 Node.js、npm、Git 和可选的 Python 环境。GitHub Actions 的 [checkout](https://github.com/actions/checkout)、[setup-node](https://github.com/actions/setup-node) 和 [setup-python](https://github.com/actions/setup-python) 只用于持续集成。增加任何第三方材料之前应固定版本，保存许可、署名和变更信息，并核对适用的通知与再分发要求。

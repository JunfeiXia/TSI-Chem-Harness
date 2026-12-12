# 第三方来源与分发范围

本版 npm 包内的实现、说明和演示数据均为本项目原创。包内不附第三方运行时代码、论文、反应记录、评测题、数据库、模型权重或服务凭据。项目许可见 [LICENSE](LICENSE)。

| 对象 | 用途与边界 |
|---|---|
| [DeepSeek Harness 0.2.2-rc.5](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/LICENSE) | MIT。独立安装的可选宿主。按[插件机制](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/cookbook/extension-cookbook.zh.md)编写入口 |
| [Sage-Med-Harness](https://github.com/uni-medical/Sage-Med-Harness/blob/c94f788aa468d8800ab37df259beb53553b7122d/docs/ecosystem-licenses.md) | 参考组件发现和评测方法。各组件权利独立 |
| [FormalGen](https://arxiv.org/abs/2611.41809v1)、[FrontierExperiment](https://blog.deepprinciple.com/introducing-frontierexperiment-zh/) | 参考前后条件核对和分阶段评审的思路。未复制论文、代码或评测集 |
| [ORD Schema](https://github.com/open-reaction-database/ord-schema)、[ORD Data](https://github.com/open-reaction-database/ord-data#license) | 后续可选交换格式和独立数据源。模式代码 Apache-2.0，数据和相关元数据 CC BY-SA 4.0。使用或再发布数据须另行履行[许可条件](https://creativecommons.org/licenses/by-sa/4.0/) |

测试使用外部 Node.js、npm 和 Git。GitHub Actions 的 [checkout](https://github.com/actions/checkout) 和 [setup-node](https://github.com/actions/setup-node) 只用于持续集成。增加任何第三方材料之前应固定版本，保存许可、署名和变更信息，并核对适用的通知与再分发要求。

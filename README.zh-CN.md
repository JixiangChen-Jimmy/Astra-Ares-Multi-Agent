# Astra-Ares Multi-Agent

基于 [Astra-Ares](https://github.com/miuuyy/Astra-Ares) 的独立项目，使用打过原生补丁的 **Codex 0.177.3**。提供两种模式，安装后可以切换，历史记录共用同一个目录。

| 模式               | 行为                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `adaptive`（默认） | Astra-6.3-Jev 动态思考强度：初始 medium，最高 high；不启用自动多 agent 路由                 |
| `multi-agent`      | Root 动态调档；核心实现固定 Sol 6.2 high；简单代码／明确执行使用 Sol-6.2-Jev 自适应推理强度 |

多 agent 模式下，普通审查为 Astra 6.3 low，核心审查为 Astra 6.3 medium，研究为 Sol 6.2 high。子任务开始前选择模型，并等待原生应用确认；中途失败或范围扩大交回 Root 重新分配，不偷偷热换模型。

## 安装和配置

请下载 [v0.8.0 发布包](https://github.com/JixiangChen-Jimmy/Astra-Ares-Multi-Agent/releases/tag/v0.8.0)，内含配套的 Codex 0.177.3 和 Astra 6.3 路由。旧版仅作历史存档，不建议新安装使用，也不能与新版源码混用。长期升级、固定会话目录和回退说明见[维护指南](docs/upgrading.md)。

需要 Node.js 22+、npm、你自己的 Codex 模型访问权限和 Jev API key。Python 3 用于可选的离线选择器检查及源码构建工具。v0.8.0 预编译包实际验证的平台为 Linux x86_64，依赖 glibc 2.39+ 和 OpenSSL 3；其他平台的源码构建要求见[安装说明](docs/installation.md)。

下载并解压原生发布包，进入解压目录：

```sh
npm ci --omit=dev
node bin/ares.mjs setup --binary "$PWD/native/bin/codex" --provider typesafe --mode adaptive
node bin/ares.mjs configure --provider typesafe
npm link
```

输入的是你自己的 TypeSafe Jev key；隐藏输入，不会写进项目。Codex 本身的模型认证独立配置，必要时运行 `astra-ares login`。项目不会提供别人的账户或模型权限。

也可克隆源码后执行 `npm ci`、`npm run setup -- --provider typesafe --mode adaptive`、`npm link`。源码安装需要编译 Rust 原生补丁，耗时显著高于使用兼容的预编译包。详见[构建说明](docs/building.md)。

## 日常使用

只开 Astra 动态调档：

```sh
ares mode adaptive
astra-ares -C /你的项目目录
```

使用多 agent：

```sh
ares mode multi-agent
astra-ares -C /你的项目目录
```

临时切换一次：

```sh
astra-ares --ares-mode multi-agent -C /你的项目目录
```

恢复历史：

```sh
astra-ares -C /你的项目目录 --no-alt-screen resume
```

配置切换影响下次启动，已经运行的进程不会原地改变。两个模式共用历史，不需要分别 export 不同的目录。项目不会默认关闭 Codex 的权限确认；只有你明确需要时才自行添加 `--yolo`。

## Sol 6.2 摘要与历史角色

- **Luna low**：可选的语义摘要器，为 Jev 提供压缩后的上下文，不执行任务、不替换主模型历史。
- **历史 Luna 角色名**：为兼容已有会话保留，实际使用 Sol 6.2 max；新建简单任务使用 Sol-6.2-Jev 自适应强度。

Jev 的决策最长沿用五次模型生成。子任务按类型确定模型，不再使用旧版 Sol/Luna 价格快照作选择参考。超时和失败有有限重试、隔离及短租约保底，日志会区分成功决策与保底。

## 数据和验证边界

Jev 会收到任务、公开进度及工具结果的有限视图；启用摘要时 Luna 也会收到待压缩上下文。压缩不等于匿名化，使用前需确认这些内容允许发给所选服务。仓库及发布包不包含个人 key、聊天历史、私人网关配置或项目数据。

真实模型和原生路由已有集成验证，两个模式另有离线测试；上游 Codex 全工作区测试并非全部通过。断连／网络拒绝后进程清理等已知限制见[验证说明](docs/validation.md)，本项目没有宣称修复这些上游问题。

[English](README.md) · [完整配置](docs/configuration.md) · [排错](docs/troubleshooting.md) · [许可证](LICENSE)

## 子 agent 的 session fast 设置

主会话中输入 `/agent-fast on`，让本会话派出的子 agent 使用 fast；主会话的速度、模型和推理深度保持原设置。`/agent-fast off` 让子 agent 使用标准速度，`/agent-fast inherit` 恢复跟随主会话。设置保存到会话，resume 后保留，并从子 agent 的下一次请求生效。

也可以在启动或恢复时指定：

```sh
astra-ares --agent-fast on --no-alt-screen resume
```

现有 `/fast` 仍控制主会话；只有子 agent 选择 inherit 时才跟随它。fast 的可用性与费用由实际模型和服务商决定；配置 fast 不保证服务商一定提供更短延迟。

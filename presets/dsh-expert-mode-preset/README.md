# dsh-expert-mode-preset（专家模式 v0.9.2）

把上游 [`Asher-2000/dsh-expert-mode`](https://github.com/Asher-2000/dsh-expert-mode) v0.9.2 移植到 DSH 0.2 的 Agent 预设包：
**首席协调官 + 17 位领域专家**，按任务特性自动委派，专家之间通过文件消息总线直接通信。

- **`config.id`**：`expert-mode`
- **显示名**：专家模式 v0.9.2　**order**：5（排在预设列表最前）
- **`plugins` 行数**：47

## 分工

| 角色 | 干什么 |
|---|---|
| 首席协调官 | 拆解任务、判断该不该委派、把活分给对应的专家；简单任务自己直接答 |
| 17 位领域专家 | 数据分析、文案、法务、产品、前端、UI/UX、架构、运维等，各自带方法论文档 |
| 通信与调度 | 专家之间用文件消息总线（`bus.py`）直接对话，内容不经协调官转手；多步骤任务用任务板（`taskboard.py`）排队 |

质量门禁由 `quality-gates.md` 把关交付；方法论文档在安装后的包目录里，会在第一次使用时复制一份可写的
`.expert-mode/` 到会话工作区。

## 移植改动（相对上游 v0.9.2）

1. `persona` 行：`text:` 改成 `prefix:`（当前 `dsh-persona` schema）。
2. 去掉 `router-bootstrap`：它引用的 `.mjs` 上游包里没有打包。
3. `workflow-worker-thread` 换成 `workflow-ptc`（当前 worker-thread provider）。
4. `persona` 里的方法论文档路径改指安装后的包目录；可写副本在会话工作区里现做。

## 构成

| 文件 | 作用 |
|---|---|
| `cordis.patch.yml` | 预设插入行，`id: preset-expert-mode`；内含完整的 `plugins` 清单 |
| `agent.cordis.yml` | 预设内部的 agent 面组装（标准编程 agent 的完整一套） |
| `package.json` | 包元数据，`dsh.bundle.patch` 指向上面两个文件 |

## 安装

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-expert-mode-preset@link:<clone>/presets/dsh-expert-mode-preset
```

再在 `dsh.profile.bundles` 登记 `@local/dsh-expert-mode-preset`，重启 dsh web。

## 注意

- 这个预设**不是**从市场装的包，是本仓维护的移植版；升级上游时要重新走一遍上面四条移植改动。
- 换机器后要检查 `persona` 里指向方法论文档的绝对路径是否还对得上。

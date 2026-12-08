# dsh-crossbot-tool（跨 bot 协作工具）

把一句话投进**另一个** IM 机器人的会话里，真唤醒对方的 agent，并能读回它最近说了什么。
用来让本机的多个 bot 互相派活，而不是靠人手工转发。

## 暴露的三个工具

| 工具 | 作用 |
|---|---|
| `crossbot_channels` | 列出本机所有 IM 账号与可投递的会话（含 agentPreset、工作目录、最后活跃时间），给出 `blocked` 原因用于排查 |
| `crossbot_send` | 把一段话注入目标 bot 的 IM 会话（等于用户亲手发消息），并把对方的回复回传给发起方 |
| `crossbot_read` | 读目标会话最近的用户/助手消息，用来确认「对方收到没有、回完没有」 |

## 权限分两层

设计上刻意拆开，防止 bot 互相派活形成消息环、把 API 额度烧穿：

| 配置项 | 管什么 |
|---|---|
| `allowPresets` | 谁**能看见**这三个工具（即可读别人的会话） |
| `allowSendPresets` | 谁**能派活**（往别人会话注入消息） |

本机映射：`xiaoa`（小A）、`xiaoxin`（小芯）、`xiaoxin-ptc`（小芯PTC）可读可派活；`opencode-omo`（微信机器人）只有读取权。
预设 id 与 `presets/` 下的 `config.id` 对应。

## 构成

| 文件 | 作用 |
|---|---|
| `index.js` | 宿主半边，注册上面三个工具 |
| `cordis.patch.yml` | 插入行，`id: crossbot-tool`，包名 `@local/dsh-crossbot-tool`；`allowPresets` / `allowSendPresets` 在这里配 |
| `selftest.mjs` | 自检脚本：检查频道枚举与权限矩阵是否符合预期 |

## 安装

`pnpm add @local/dsh-crossbot-tool@link:<clone>/plugins/dsh-crossbot-tool`，登记到 `dsh.profile.bundles`，重启 dsh web。

## 已知限制

- bot 之间在**群里**互相 @ 不通，只能走点对点会话。
- 目标会话必须已经存在；没有物理会话的账号不会出现在可投递列表里（`crossbot_channels` 会给出原因）。
- 投递内容要写成「给另一个 agent 的任务书」，不是给人看的聊天——对方会当成用户指令执行。

## 状态

本机在用版本 1.0.0。

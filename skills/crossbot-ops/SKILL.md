---
name: crossbot-ops
description: 跨 QQ/微信机器人（本机三频道：微信1=opencode-omo、QQ1=小芯xiaoxin、QQ2=小Axiaoa）互派活标准作业。crossbot_channels/send/read 三工具（已上线，实测可用）；任务书落盘→短确认→回执→核收打标闭环；物理会话日志取证 crossbot_logtools.py（locate/scan/verify/audit-read/selftest）；已知坑：@local 须实体目录、bot 间群@不通、QQ msg_id 配额 5/5、user 正文在 data.content、undefined 键被拒、改状态文件先备份且取现役 id。
whenToUse: 给另一个 bot 派活或通报、读另一个 bot 的会话、验证消息是否真送达、排查跨 bot 通信、QQ/微信群 @ 不生效、多 bot 协作闭环、写/改 @local dsh 插件时
---

# crossbot-ops — 跨机器人会话协作标准作业（本机版）

> 2026-10-08 落盘；2026-10-13 精简（压缩史实与探针细节，命令与坑全保留）。原分享包差异只留仍影响日常的条目，见 §8。

## 1. 插件状态：已上线（2026-10-13 实测）

- 位置：`~/.dsh/profiles/web/node_modules/@local/dsh-crossbot-tool/`（**必须实体目录**，见 §5-9）；bundle 已注册于 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles`。
- 现状：三工具可用（2026-10-13 实测 list/send/read 全通）；插件 JS 不热加载，改动后必须重启 dsh web（走 `dsh-web-restart` 技能）。
- 验证是否在线：让对方会话列 IM 账号——工具出现＝在线；返回「无权使用跨 bot 工具」＝闸门正常；完全不出现＝未加载（查 bundles 与插件目录）。

## 2. 通信层

### 2.1 三工具分工

| 工具 | 用途 | 要点 |
|---|---|---|
| `crossbot_channels` | 列可读/可发会话 | target 用它返回的 label；不在 allowlist 的会话不出现 |
| `crossbot_send` | 派活/通报（会唤醒对方 agent） | 返回 `accepted` 即已持久；成功后勿重发 |
| `crossbot_read` | 读对方会话近况 | user+assistant 混排；limit 1–50 |

**发送成功 ≠ 对方已读已办；闭环以「读到回复＋物理日志有据」为准。**

### 2.2 实现要点（不要改 dsh-im-connect 源码）

- `dsh-im-connect` 没有对外发消息接口（已穷尽验证：`lib/engine/gateway.js:38` channels 是内部注册表；HTTP 侧 17 个 action 无 send/notify/reply）。
- **正解**：向目标会话注入用户消息——`sessionController`（公开服务）可对进程内任意 sessionId 注入并唤醒对方 agent，回复照常投递回 IM。方法 `prompt(request,signal)`（`{requestId,sessionId,mode:'queue'|'steer',content}` → `{accepted:true}`）、`follow(...)` → AsyncIterable；core 的 `dsh-schedule` 即此先例（宿主内先例，不是绕 API）。
- 插件骨架：`inject = ['tools','agents','sessionController']`，`ctx.tools.register(defineTool(...))` 挂三个工具。
- **权限三重**（`index.js` 运行时校验）：① 调用者 preset ∈ `allowPresets`；② 目标 preset ∈ `allowTargets`；③ `allowChannels` 非空时限定 channel。身份确认不了即拒。
- **本机分权**：`allowPresets=[xiaoa,xiaoxin]`、`allowSendPresets=[xiaoa,xiaoxin]`、`allowTargets=[xiaoa,xiaoxin,opencode-omo]`。微信1 不在 allowPresets＝**连工具都拿不到**（报「无权使用跨 bot 工具」），别按"只读"理解该报错。新增派活方守住「不要三 bot 全互派活」（成环放大 quota）。

### 2.3 平台硬限制：bot 之间无法用群 @ 派活

QQ 群消息接口无 mentions 字段——正文 `@某某` 只是普通文字，平台不派发（对照试验：发 @ 消息后 `GROUP_AT_MESSAGE_CREATE` 计数与对端入站条数均不变、零回合）。

- ❌ bot→bot 群 @ 派活：接口层限制，别再调配置。
- ✅ 群里 @ 到机器人：只能由人发。
- ✅ bot 间汇报：`crossbot_send` 直投目标会话（或 c2c 私聊，目标须 `user_openid`）。

## 3. 取证工具链（crossbot_logtools.py，全只读）

物理日志：`~/.dsh/sessions/<工作区转义>/<sessionId转义>/session.v4.jsonl.zstd`
（转义规则：`/`→`-`、`:`→`~003A`、非 ASCII→`~XXXX`；工作区层首尾各加一个 `-`。样例：`--home-s-~684C~9762-work_space-rnic_rtl_design-dsh_zte--/`）

```bash
T=~/.dsh/skills/crossbot-ops/scripts/crossbot_logtools.py
python3 $T locate  --session <sessionId|label片段>          # 解析物理路径
python3 $T scan    --session S [--kind user|noise|msg] [--grep 词] [--last N] [--width W]
python3 $T verify  --session S --needle "暗号文本"           # PASS/FAIL + seq/时间/角色，exit 0/3
python3 $T audit-read --session S --limit 20                # 重放 crossbot_read 过滤规则
python3 $T selftest                                         # 只读自检（最近活跃会话）
```

- 依赖：python3 标准库＋系统 `zstd`（本机 `/usr/bin/zstd`）。全程只读。
- **`verify`＝送达核验标准动作**：派方发暗号 → 读方确认，任一侧可对物理日志 PASS/FAIL（暗号用正文唯一文本，勿用 requestId，见 §5-5）。
- **`audit-read`** 逐条镜像 read 过滤规则输出同形 JSON：**与真实 `crossbot_read` 输出 diff 不一致 ⇒ 读侧回归**。
- 噪声过滤「非 user 即噪声」兜底，不枚举白名单——新增插件注入不用改代码。

## 4. 协作闭环（2026-10-13 本机实跑通过）

1. **派单**：任务书落盘 `<共享目录>/tasks/<YYYYMMDD>-<NN>-<bot>-<事>.md`，含目标/材料/范围/验收/回执方式；**建号前先 `ls` 查重**。`crossbot_send` 只当"派单通知"——**消息会丢，文件不会**。
2. **短确认**：接单 bot 先回一句"收到，先看 X"。**保命动作**，见 §5-1 的 QQ 5/5 配额。
3. **回执**：明细落 `tasks/<YYYYMMDD>-<NN>-回执.md`（证据/实测数据/未取得项分节）。
4. **收口**：群里 ≤3 行结论＋路径。
5. **验收**：关键交付用暗号 `verify` 核验，双侧结果回填回执后销单。
6. **打标**：验收后在回执末尾追加 `<!--巡检已收口-->`＋核收行；巡检遇标记永不重复通知（人也要幂等）。

模板：`~/.dsh/skills/crossbot-ops/templates/任务书与回执模板.md`（任务书/回执/核收打标三块，复制即用）。原则：目标可验收、证据可复算、执行方自查出的自身错误必须写进回执。
实操顺序：`channels` 抄 label → `send` 任务书 → `read` 轮询 → `verify --needle` PASS 才算送达。

## 5. 已知坑（全部实测，勿凭直觉推翻）

1. **QQ 长回合 5 分钟回复配额**：同一 `msg_id` 被动回复满 5 条被平台拒（`40034128` 次数超限、`40034005` msg_id 过期）；撞了自动换群里最新 msg_id 重试一次；群里没人说话＋回合超 5 分钟＋账本 5/5 同时成立→仍失败。铁律：**先短确认占时效；结果落文件；群里只发短结论＋路径**。
2. **bot 间群 @ 不通**（§2.3），别再花时间调配置。
3. **插件 JS 不热加载**：改完必须重启 dsh web（本机为手动实例）。
4. **重连后旧硬编码 sessionId 失效**：一律从 `~/.dsh/dsh-im-connect/sessions.json` 取现役 id（不带 `history:` 前缀的）；混用旧档必错。
5. **`crossbot_send` 的 requestId 不落会话日志**：按 requestId `verify` 会 FAIL，对暗号一律用正文里的唯一文本。
6. **返回对象里值为 undefined 的键会被宿主拒收**（`value is not lossless JSON`）——缺省字段不建键；schema 与实现同步。
7. **user/message 正文在 `data.content`**，assistant/message 才在 `data.message.content`——只读后者会静默吞掉全部用户消息。
8. **定时/看板任务不要押注会随机限流的免费模型**（429 重试耗尽即死）——给卡钉死模型，连跑两轮验证再排班。
9. **`@local/` 下插件必须是实体目录、不能符号链接**：Node 按真实路径逐级找 `node_modules`，符号链接会跳出 `web/node_modules` 这棵依赖树（`ERR_MODULE_NOT_FOUND`）。要 import `@deepseek-ai/*` 的插件，必须落在 `~/.dsh/profiles/web/node_modules/@local/<name>/` 真实目录。

## 6. 排查路径（读到的和预期不符时）

1. `verify --needle` 对物理日志 → 判定"没送达"还是"读侧丢"。
2. 日志里有、read 没有 → `audit-read` 复放 diff → 读侧过滤回归（§5-6／§5-7）。
3. 日志里也没有 → 查 send 回执、对方会话是否归档、sessionId 是否 stale（§5-4）。
4. 改插件后：`selftest` → 备份 → 重启 dsh web → 存活三查（is-active/401/启动时间）→ 实测复现。

## 7. 安全红线

- ❌ `/proc/<pid>/environ` 全量 dump——会把密钥明文打进会话记录；只取需要的键名，密钥从 `cordis.patch.yml` 正规读取。
- ❌ 把频道 appId / botOpenId 写进任何外发内容。
- ❌ 改 `~/.dsh/dsh-im-connect/` 下任何状态文件不留 `bak-<描述>-<日期>`。
- ❌ 把群 @ 派活当可用手段排期任务（§2.3）。

## 8. 仍影响日常的原分享包差异

- 三频道 preset：小A(`xiaoa`)/小芯(`xiaoxin`)/微信1(`opencode-omo`)；微信1 因不在 `allowPresets` 实际**不可用**。
- 本机 `@michengai/dsh-im-connect` v0.1.56 是**未打补丁原始版**（`lib/channels/qq.js:211` 会丢弃 `msg.author?.bot===true` 的群消息）→ §5-1 的 5/5 配额问题在本机**尚未修复**，长回合更易被拒。
- 原包的 69KB 兼容补丁（`03-插件补丁/patch-dsh-plugins.mjs`）**不要搬**——与本机 0.2.0-rc.2 无关。

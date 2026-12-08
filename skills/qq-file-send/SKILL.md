---
name: qq-file-send
description: 把本地文件当文件卡片发到 QQ（官方机器人接口直连）。DSH 通道自带的「文件回传」已坏（2026-09-23 起 gateway.log 79 次失败），只能用 scripts/qq_send_file.py 走 upload_prepare→分片PUT→part_finish→files→messages(msg_type=7)。含三频道 appId/openid 与凭据位置、必填字段坑（file_size 要字符串、要 sha1 不要 sha256、md5_10m、part index 从 1 起、part_finish 漏 block_size/md5 报 850012）、错误码表。
whenToUse: 通过 QQ 把文件/文档/PDF/脚本发给用户、QQ 发附件、QQ 不能发文件、文件回传失败、给 QQ 单聊或群聊推文件、排查 QQ 富媒体上传报错时
---

# QQ 发文件技能（官方机器人接口直连）

## 一句话

QQ 通道的**文字和语音正常**，但 DSH 自带的「文件回传」坏了；发文件必须直连 QQ 官方机器人富媒体接口，现成工具是本技能自带的 `scripts/qq_send_file.py`。

## 1. 什么时候用

- 用户说「把 X 文档 QQ 发我」「发个 PDF 过来」「文件发我」
- 有产出物要落到用户手机上（PDF/md/日志/表格）
- 排查「QQ 收不到附件」「文件回传失败」

## 2. 环境事实（2026-10-30 实测）

| 项 | 值 |
|---|---|
| 频道配置 | `~/.dsh/dsh-im-connect/channels.json` |
| 凭据 | `~/.dsh/.credentials.yaml`，键名 `im_connect_<channelId>_appSecret`（channelId 本身已含 `qq_`，别写成 `im_connect_qq_<…>`） |
| 取 token | `POST https://bots.qq.com/app/getAppAccessToken` body `{appId, clientSecret}` |
| 业务 API | `https://api.sgroup.qq.com`，头 `Authorization: QQBot <access_token>` |

| 频道 | channelId | appId | ownerOpenId（=用户本人） |
|---|---|---|---|
| 小芯 | `qq_dff30a90fc65` | 1905593784 | `551F661C9A745C2BAAF9F158F857A6E6` |
| 小A | `qq_599ad06249de` | 1905694497 | `6ECE18D92D3215DCCEF4DC08C4AC6514` |
| 小芯PTC | `qq_af2ecb9b6eff` | 1905718721 | `444AD05D92BF4CF2C065EFA8059D442C` |

会话自检：`DSH_SESSION_ID=dsh-im-session-…` + `gateway.log` 里出现本会话 id，说明当前就是 IM 会话，可以直接发到聊天里。

## 3. 现役工具

```bash
python3 scripts/qq_send_file.py <文件> [更多文件…] [--channel 小芯|小A|小芯PTC] [--to OPENID] [--dry-run]
```

- 默认发到该频道的 ownerOpenId（用户本人）
- `--dry-run` 只跑到 upload_prepare 校验，不真发 —— **发送前先跑这个**
- 单文件上限 200 MB，>10 MB 自动分片（按服务端下发的 block_size）
- 脚本不打印 secret / file_info；错误原样打 QQ 的 code 与 message

工作区副本：`/home/s/桌面/work_space/rnic_rtl_design/dsh_analysis/scripts/qq_send_file.py`

## 4. 手工流程（脚本不可用时照这个做）

1. **预上传** `POST /v2/users/{openid}/upload_prepare`
   ```json
   {"file_type":4,"file_size":"<字节数字符串>","file_name":"x.pdf",
    "md5":"<整文件md5>","sha1":"<整文件sha1>","md5_10m":"<前10002432字节md5>"}
   ```
   → `upload_id`、`block_size`、`parts[{index,presigned_url,block_size}]`
2. **分片 PUT** 到 `presigned_url`（裸 body，带 `Content-Length`）
3. **确认分片** `POST /v2/users/{openid}/upload_part_finish`
   `{"upload_id":…,"part_index":<该片index>,"block_size":"<该片字节>","md5":"<该片md5>"}`
4. **合并** `POST /v2/users/{openid}/files` `{"upload_id":…}` → `file_info`
5. **发送** `POST /v2/users/{openid}/messages`
   `{"msg_type":7,"media":{"file_info":…},"msg_seq":1,"content":""}`

群聊把 `/v2/users/{openid}` 换成 `/v2/groups/{group_openid}`；**单聊和群聊的上传/预上传/分片接口互相隔离，不能跨用**。

## 5. 坑（都踩过）

| 坑 | 现象 | 正解 |
|---|---|---|
| `file_size` 类型 | 传整数报 40093006「请求参数错误」 | 必须是**字符串** |
| 校验字段 | 传 `sha256` 报 40093006 | 接口要 `sha1`，不是 sha256 |
| `md5_10m` | 缺失报 40093006 | 前 10002432 字节的 md5，必填 |
| `part_index` 起点 | 按 0 起自己数导致 850012 | 用 prepare 返回的 `index`（实测从 **1** 开始） |
| `part_finish` 缺字段 | 500 / `850012 call inner proxy error` | 必须同时给 `block_size` 与分片 `md5` |
| 响应截断 | 把返回切到 600 字符后 json 解析失败，误判「没拿到 upload_id」 | 解析前别截断 |
| 应答长度截断 | 不存在的接口路径读出来是登录页 HTML | 用官方 `/autogen/api/...` 明细页 |

## 6. 错误码

| code | 含义 | 处置 |
|---|---|---|
| 40093006 | 请求参数错误 | 对照第 4 节字段类型 |
| 850012 | part_finish 内部代理错误 | 补 `block_size` / `md5` 重试 |
| 850019 | 不支持的文件格式 | 检查 `file_type`（4=文件） |
| 850031 | 超过大小限制 | 单文件 ≤200 MB |
| 40093002 | 当天发送文件容量上限 | 换天或减小体积 |
| 40093001 | 分片转存异常 | 重试 |

## 7. 已证伪/别走的路

- **DSH 自带文件回传**：`~/.dsh/dsh-im-connect/gateway.log` 有 79 条「文件回传失败（Error）」，跨度 2026-09-23 → 2026-10-13，之后未成功过；`present` 工具登记交付件也**不会**触发它。用户记忆里「之前能发」可能指群聊或更早版本。
- **桌面 QQ 客户端**：本机 `/opt/QQ/qq` 常驻但停在登录页，未登录账号，ydotool 传文件这条路暂时不通。
- **crossbot_send**：只能发文字（Plain text only），发不了附件。
- **公网托管换 URL 上传**：内部文档（ZTE/ernic 分析）不上公网，别用 URL 直传方案。

## 8. 自检

1. `--dry-run` 通过 = 凭据与接口通
2. 真发后看脚本输出 `✓ 已发送 <名>（<大小>，N 片）`，再让用户确认收到文件卡
3. 失败时贴 `[code] message`，按第 6 节处置；别盲目重试消耗当日容量

## 9. 修订记录

- v1（2026-10-30）：建立。源＝给用户发 `01_DCQCN拥塞控制.pdf` 时摸清的完整链路；工具 `scripts/qq_send_file.py` 已实测发送成功（PDF 1.29 MB / md 111 KB）。

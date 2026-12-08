# 腾讯企业邮收发信工具（tencent_exmail）

给 DSH agent（及命令行）用的腾讯企业邮（exmail.qq.com）收发信能力：
**IMAP 收件/检索/读取 + SMTP 发信**，零第三方依赖（Python 3.9+ 标准库）。

- 脚本：`exmail.py`
- 默认服务器：IMAP `imap.exmail.qq.com:993`（SSL）、SMTP `smtp.exmail.qq.com:465`（SSL；587 STARTTLS 可配）

## 1. 开通（腾讯企业邮要求两步：管理员授权 + 用户开关/专用密码）

> 仅 IMAP/SMTP 走「客户端专用密码」，网页登录密码不用于程序收发。

1. **管理员侧**（管理员账号操作）：企业微信管理后台 / 企业邮管理后台内开启 **IMAP/SMTP 服务范围**，
   并把需要用这个邮箱的成员账号加入范围（未授权时客户端登录会被拒）。
2. **用户侧（两个开关）**：网页登录企业邮 → **设置 → 收发信设置** → 勾选 **「开启 IMAP/SMTP 服务」** → 保存；
   再到 **设置 → 邮箱绑定** 确认 **「安全登录」** 已开启（不开则生成不了专用密码）。
3. **生成客户端专用密码**：在 **设置 → 客户端专用密码** 区域 → **生成** → 命名（如 `dsh-agent`）→
   复制保存（**只显示一次**）。此密码就是本工具的 `auth` 字段。

## 2. 配置凭据（三选一，优先级从高到低）

### 方式 A（推荐）：专用配置文件

    mkdir -p ~/.dsh/tencent-exmail
    cat > ~/.dsh/tencent-exmail/config.json <<'EOF'
    {
      "user": "你的邮箱@公司域名",
      "auth": "客户端专用密码",
      "displayName": "你的显示名"
    }
    EOF
    chmod 600 ~/.dsh/tencent-exmail/config.json

可选字段（一般不用写）：`imapHost` / `imapPort` / `smtpHost` / `smtpPort` / `smtpSecurity`（`ssl`|`starttls`）/ `mailbox` / `timeout`。

### 方式 B：DSH 凭据库引用

在 `~/.dsh/.credentials.yaml` 的 `refs:` 段增加：

    refs:
      TENCENT_EXMAIL_USER: 你的邮箱@公司域名
      TENCENT_EXMAIL_AUTH: 客户端专用密码

### 方式 C：环境变量

    export TENCENT_EXMAIL_USER="你的邮箱@公司域名"
    export TENCENT_EXMAIL_AUTH="客户端专用密码"

## 3. 用法

    python3 tools/tencent_exmail/exmail.py probe                 # 连通性（不登录）
    python3 tools/tencent_exmail/exmail.py status                # 登录自检 + 文件夹/未读统计
    python3 tools/tencent_exmail/exmail.py folders               # 文件夹列表
    python3 tools/tencent_exmail/exmail.py list --unread --limit 10
    python3 tools/tencent_exmail/exmail.py list --since 01-Sep-2026
    python3 tools/tencent_exmail/exmail.py search FROM boss@corp.com SINCE 01-Sep-2026
    python3 tools/tencent_exmail/exmail.py read 12345 --save-attachments ./mail_att
    python3 tools/tencent_exmail/exmail.py send --to a@corp.com --subject "R2 外审包" --body "见附件" --attach ./pkg.zip
    python3 tools/tencent_exmail/exmail.py send --to a@corp.com --subject 测试 --body 正文 --dry-run
    python3 tools/tencent_exmail/exmail.py mark 12345             # 标记已读（--unseen 标未读）

- `--json`（放子命令前后均可）输出结构化结果，便于 agent 解析。
- `--mailbox "已发送"` 指定文件夹（中文名自动做 IMAP UTF-7 编码）。
- 发信正文缺省时读 `--body-file`，再缺省则读标准输入（可管道）。
- `read` 默认把 HTML 正文转纯文本；`--html-raw` 保留原文。

## 4. 故障排查

| 现象 | 原因与处理 |
|---|---|
| `IMAP 登录失败 ... LOGIN failed` | 未开 IMAP/SMTP 服务 / 未用客户端专用密码 / 管理员未授权账号 → 走 §1 三步 |
| `probe` IMAP FAIL | 网络或防火墙拦 993 → 检查网络；公司网络可能需放行 exmail.qq.com |
| `probe` SMTP FAIL | 465 被拦 → 配置改 `"smtpSecurity": "starttls", "smtpPort": 587` |
| 发信后对方未收到 | 查「已发送」文件夹与退信；企业邮有发信频率限制 |
| 中文文件夹打不开 | 用 `folders` 列出的名字原样传给 `--mailbox` |
| 附件/主题乱码 | 本工具按 RFC 2047/2231 处理；个别老客户端显示问题不影响内容 |

## 5. 安全与纪律

- **专用密码等同于邮箱读写凭据**：只存 `~/.dsh/tencent-exmail/config.json`（`chmod 600`）或 `.credentials.yaml`，不得写入工作区文档、提交、或外发。
- 邮件内容可能含敏感信息：agent 仅在用户明确指令下读取/发送；不擅自批量导出。
- 建议在邮箱后台把专用密码命名与用途登记（如 `dsh-agent`），不用时及时删除。

## 6. 安装为全局技能（可选）

把工具装到 `~/.dsh/skills/tencent-exmail/` 后，所有 DSH 会话可按技能自动加载：

    bash tools/tencent_exmail/install.sh

技能目录含 `SKILL.md`（技能说明书）、`exmail.py`（CLI 本体）、`README.md`（本文件）。
更新流程：改工作区副本 → 重跑 `install.sh` 覆盖安装。

---
name: tencent-exmail
description: 腾讯企业邮（exmail.qq.com）收发信：用 exmail.py 做 IMAP 收件/检索/读取与 SMTP 发信（probe/status/list/read/send/mark）。凡任务涉及收发腾讯企业邮箱邮件、读取收件箱、给某人发邮件、把产出物作为附件发出、查未读，先加载本技能。
whenToUse: 任务涉及腾讯企业邮/企业邮箱/exmail、收发邮件、读收件箱、发信带附件、检查未读邮件时
---

# 腾讯企业邮收发信技能

## 工具

CLI：`~/.dsh/skills/tencent-exmail/exmail.py`（零依赖 Python；若工作区内有 `tools/tencent_exmail/exmail.py` 亦可用）
凭据：`~/.dsh/tencent-exmail/config.json`（user/auth/displayName；chmod 600）

## 用法（命令均在子命令后加 `--json` 取结构化输出）

    exmail.py probe                                  # 连通自检（不登录）
    exmail.py status                                 # 登录自检 + 收件箱统计
    exmail.py list --unread --limit 10               # 最近未读
    exmail.py list --since 01-Sep-2026               # 某日之后
    exmail.py search FROM someone@corp.com SINCE 01-Sep-2026
    exmail.py read <uid> [--save-attachments DIR] [--html-raw]
    exmail.py send --to a@b.com[,c@d.com] --subject 主题 --body 正文 [--attach FILE]... [--html] [--dry-run]
    exmail.py mark <uid> [--unseen]

## 纪律

- 凭据只读不打印：绝不把 auth/专用密码输出到对话、文件或日志。
- 发信前先 `--dry-run` 检查；对外发送、批量读取前必须得到用户确认（收件人/主题/附件清单）。
- 读取到的邮件内容视为用户隐私：仅在完成任务所需范围内引用，不外传。
- 登录失败先看是否缺客户端专用密码（腾讯企业邮要求网页端开启 IMAP/SMTP + 生成专用密码）。

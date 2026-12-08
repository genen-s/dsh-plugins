---
name: restate-gate
description: 复述门审计——读 DSH 会话日志，逐条查出「写盘类动作之前有没有先输出【我的理解】并等确认」，给出违规清单与比例。用于收口自检、事后追责、以及验证 AGENTS.md §0（复述门）是否真的被执行。
whenToUse: 收口前自检（本轮写过文件/跑过多步命令）、用户质疑"你是不是没复述就直接改了"、需要审计某个工作区最近几轮的执行纪律时
---

# 复述门审计（restate-gate）

对应 `~/.dsh/AGENTS.md` §0 第 6 条「自检不依赖自觉」。**只做事后审计，不阻断执行**——DSH 内核没有工具调用前的拦截钩子。

## 用法

    python3 ~/.dsh/skills/restate-gate/gate_audit.py                    # 当前目录工作区、最近 1 次会话
    python3 ~/.dsh/skills/restate-gate/gate_audit.py --last 5           # 最近 5 次
    python3 ~/.dsh/skills/restate-gate/gate_audit.py --cwd <工作区路径>  # 指定工作区
    python3 ~/.dsh/skills/restate-gate/gate_audit.py --session <path>   # 指定 session.v4.jsonl.zstd
    python3 ~/.dsh/skills/restate-gate/gate_audit.py --tail 0           # 全量解析（默认只解末尾 4 万行）

退出码：`0` 无违规 / `1` 有违规 / `2` 找不到会话日志。

## 判定口径

- **写盘类调用**：`write` / `edit` / `multi_edit`；`bash` 里出现 `>`（排除 `>/dev/null`、`2>&1`）、`>>`、`rm`、`mv`、`cp`、`sed -i`、`tee`、`git push`、`chmod`。
- **合规**：该次调用之前、**同一轮**内出现过 `【我的理解】`。
- **违规**：没出现过就动笔 → 记一条（时间｜工具｜目标｜轮次）。

## 输出怎么读

    ✗ 15:45:12  turn=28  bash   cd <工作区> && python3 - <<'PY' import pathlib p=...
    合计：写盘类调用 53 次，违规 53 次（100%），带复述标记的轮次 2

- 比例高说明"先动手后汇报"成习惯；**带复述标记的轮次**是唯一正面计数。
- 收尾自检要求：违规数 = 0，或每条都有说明（例如"用户已显式说直接做"）。

## 坑（都已踩过）

1. **慢**：一次要解压整个 `session.v4.jsonl.zstd`，大会话 30s+。`--tail` 只减少解析量；要更快就用 `--session` 指定小文件。
2. **会话目录名**：`/`→`-`，非 ASCII 字符→`~XXXX`（连续字符直接拼接），首尾补 `-`；找不到时退回"目录名含 basename 粗筛 + 首行 cwd 校验"。
3. **子会话日志**首行不一定是 `session` 事件 → `session_cwd()` 取不到就跳过，不会误判。
4. **bash heredoc 会被计入写盘**（`cat > file`、`python3 - <<PY` 里的写入）——这是有意的：那也是最常见的"静默改动"通道。
5. **`/dev/null` 噪声**已过滤；`mkdir -p` 不算写盘（只建目录）。

## 与 AGENTS.md 的关系

- §0 第 1–3 条：什么时候必须先复述（触发器清单、模板、豁免权归用户）。
- §0 第 6 条：收尾前跑本工具，违规数必须为 0 或已说明原因。
- 想把"阻断"做到真拦住：要么把 DSH 的写类工具审批策略从 `never` 改回 `ask`（人工点确认），要么写插件走 `agent.inbox` 注入纠偏消息（需重启 dsh web）。

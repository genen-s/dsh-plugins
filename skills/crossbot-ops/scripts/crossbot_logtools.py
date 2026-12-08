#!/usr/bin/env python3
"""crossbot_logtools.py — 跨机器人会话取证工具链（只读）。

背景：crossbot_read 走宿主 sessionController.follow API；排查"读到的和实际不一致"时
需要对着物理会话日志（~/.dsh/sessions/<工作区转义>/<sessionId转义>/session.v4.jsonl.zstd）
取证。本脚本把 20261007-02/05 两单修复中人工做过的取证动作固化成命令：

子命令（均支持 -h）：
    locate     解析 sessionId → 物理日志路径（含转义规则验证）
    scan       会话事件流水（角色/噪声分类/时间/正文摘要，可过滤）
    verify     对暗号：按关键词在真实日志中定位送达证据（seq/时间/角色 + PASS/FAIL）
    audit-read 按插件 index.js 完全相同的过滤规则重放 crossbot_read（#13 类回归探针）
    selftest   对最近活跃会话跑只读自检

依赖：python3 标准库 + 系统 zstd。全程只读，不改任何状态文件。

事件分类（2026-10-07 实测 session.v4.jsonl.zstd）：
    user/message + data.source.kind='user'   → 真实用户消息（含 IM 注入/巡检注入）
    user/message + 其他 kind                  → harness 噪声（time-context/dsh-mnemon/
                                                skill-catalog/agent-instructions/runtime-context）
    assistant/message → data.message.content  → bot 回复
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

NOISE_KINDS = {"time-context", "dsh-mnemon", "skill-catalog",
               "agent-instructions", "runtime-context", "tool-jobs"}


def die(msg: str, code: int = 1) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(code)


# ── 路径转义（对照 ~/.dsh/sessions/ 实测逆向） ─────────────────────────
def _mangle_part(s: str) -> str:
    out = []
    for ch in s:
        if ch == "/":
            out.append("-")
        elif ch == ":":
            out.append("~003A")
        elif ord(ch) < 128 and (ch.isalnum() or ch in "-_."):
            out.append(ch)
        else:
            out.append(f"~{ord(ch):04X}")
    return "".join(out)


def mangle_workspace(path: str) -> str:
    """工作区根目录名：'-' + 逐字符转义 + '-'（2026-10-07 实测：--home-sun-- 形状）。"""
    return "-" + _mangle_part(path) + "-"


def mangle_session(sid: str) -> str:
    """sessionId 目录名：仅逐字符转义（':' → '~003A'），无包边（实测）。"""
    return _mangle_part(sid)


def dsh_home() -> Path:
    return Path(os.environ.get("DSH_HOME") or Path.home() / ".dsh")


def _sessions_root() -> Path:
    return dsh_home() / "sessions"


def _load_sessions_json() -> dict:
    f = dsh_home() / "dsh-im-connect" / "sessions.json"
    if not f.is_file():
        die(f"找不到 {f}")
    return json.loads(f.read_text(encoding="utf-8"))


def resolve_session(ref: str) -> dict:
    """ref = sessionId 或 label 片段（如 小汇/dm）→ sessions.json 条目。"""
    data = _load_sessions_json()
    for key, s in data.items():
        if key.startswith("history:"):
            continue
        if ref == s.get("sessionId") or ref == key or ref in key:
            return s
    # 再试 history: 键
    for key, s in data.items():
        if ref == s.get("sessionId") or ref in key:
            return s
    die(f"sessions.json 中找不到匹配 {ref!r} 的会话（可先看 crossbot_channels）", 2)


def locate_log(session_id: str, cwd: str) -> Path:
    cand = _sessions_root() / mangle_workspace(cwd) / mangle_session(session_id) / "session.v4.jsonl.zstd"
    if cand.is_file():
        return cand
    # 兜底：全 roots 按子目录名搜
    hit = [p for p in _sessions_root().glob(f"*/{mangle_session(session_id)}/session.v4.jsonl.zstd")]
    if hit:
        return hit[0]
    die(f"未找到物理日志：{cand}（兜底搜索也无果）", 2)


# ── 事件解析 ──────────────────────────────────────────────────────────
def read_events(log: Path) -> list[dict]:
    proc = subprocess.run(["zstd", "-dc", str(log)], capture_output=True, text=True)
    if proc.returncode != 0:
        die(f"zstd 解压失败: {proc.stderr.strip()[:200]}")
    events = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return events


def text_of(content) -> str:
    """镜像插件 index.js textOf：content 是 [{type:'text',text}] 块数组。"""
    if not isinstance(content, list):
        return ""
    parts = [str(b.get("text") or "") for b in content
             if isinstance(b, dict) and b.get("type") == "text"]
    return "\n".join(parts).strip()


def classify(e: dict) -> tuple[str, str]:
    """→ (role, kind)：role ∈ user/assistant/noise/other；kind 细分。"""
    t = e.get("type")
    d = e.get("data") or {}
    if t == "user/message":
        k = str((d.get("source") or {}).get("kind") or "?")
        return ("user", k) if k == "user" else ("noise", k)
    if t == "assistant/message":
        return "assistant", "assistant"
    return "other", str(t or "?")


def fmt_time(ms) -> str:
    try:
        return datetime.fromtimestamp(ms / 1000).strftime("%m-%d %H:%M:%S")
    except (TypeError, ValueError, OSError):
        return "?"


# ── 子命令 ────────────────────────────────────────────────────────────
def cmd_locate(a) -> int:
    s = resolve_session(a.session)
    log = locate_log(s["sessionId"], s.get("cwd") or "")
    print(log)
    print(f"# sessionId={s['sessionId']}")
    print(f"# cwd={s.get('cwd')}  updatedAt={s.get('updatedAt')}  preset={s.get('agentPreset')}")
    return 0


def cmd_scan(a) -> int:
    s = resolve_session(a.session)
    log = locate_log(s["sessionId"], s.get("cwd") or "")
    want = a.kind
    rows = []
    for e in read_events(log):
        role, kind = classify(e)
        if want == "msg" and role not in ("user", "assistant"):
            continue
        if want in ("user", "assistant", "noise", "other") and role != want:
            continue
        d = e.get("data") or {}
        text = (text_of(d.get("content")) if role == "user"
                else text_of((d.get("message") or {}).get("content"))
                if role == "assistant" else "")
        if a.grep and a.grep not in text:
            continue
        rows.append((e.get("seq"), fmt_time(e.get("time")), role, kind, text))
    if a.last:
        rows = rows[-a.last:]
    for seq, ts, role, kind, text in rows:
        head = text.replace("\n", "\\n")[:a.width]
        print(f"seq={seq!s:>5}  {ts}  {role:9}/{kind:18}  {head}")
    print(f"# 共 {len(rows)} 条（会话 {s['sessionId']}）", file=sys.stderr)
    return 0


def cmd_verify(a) -> int:
    s = resolve_session(a.session)
    log = locate_log(s["sessionId"], s.get("cwd") or "")
    hits = []
    for e in read_events(log):
        role, kind = classify(e)
        if role not in ("user", "assistant"):
            continue
        d = e.get("data") or {}
        text = (text_of(d.get("content")) if role == "user"
                else text_of((d.get("message") or {}).get("content")))
        if a.needle in text:
            hits.append((e.get("seq"), fmt_time(e.get("time")), role, kind, text))
    for seq, ts, role, kind, text in hits:
        print(f"seq={seq!s:>5}  {ts}  {role}/{kind}  {text.replace(chr(10), chr(92)+'n')[:120]}")
    verdict = "PASS（已送达，物理日志有据）" if hits else \
        f"FAIL（日志中无 {a.needle!r}）——可能未送达/会话错/被吞，用 scan 复核"
    print(f"[{verdict}]  命中 {len(hits)} 条")
    return 0 if hits else 3


def cmd_audit_read(a) -> int:
    """逐条镜像插件 crossbot_read 的过滤规则（index.js :386-429），输出同形 JSON。
    与真实 crossbot_read 输出 diff 不一致 ⇒ 读侧回归（#13 类）。"""
    s = resolve_session(a.session)
    log = locate_log(s["sessionId"], s.get("cwd") or "")
    messages = []
    for e in read_events(log):
        if e.get("type") not in ("user/message", "assistant/message"):
            continue
        if e.get("surfaceOp") and e.get("surfaceOp") != "append":
            continue
        d = e.get("data") or {}
        if e["type"] == "user/message":
            if (d.get("source") or {}).get("kind") != "user":
                continue
            text = text_of(d.get("content"))
        else:
            text = text_of((d.get("message") or {}).get("content"))
        if not text:
            continue
        entry = {"role": "user" if e["type"] == "user/message" else "assistant", "text": text}
        if isinstance(d.get("turn"), int):
            entry["turn"] = d["turn"]
        if isinstance(e.get("time"), int):
            entry["time"] = e["time"]
        messages.append(entry)
    kept = messages[-a.limit:]
    result = {"sessionId": s["sessionId"], "messages": kept,
              "truncated": len(messages) > len(kept)}
    if len(messages) == 0:
        result["note"] = "该会话暂无消息：可能从未通过 IM 发过消息，或对方已归档会话。"
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def cmd_selftest(_a) -> int:
    """对 sessions.json 最近活跃会话做只读断言。"""
    data = _load_sessions_json()
    live = [(v.get("updatedAt") or "", k, v) for k, v in data.items()
            if not k.startswith("history:")]
    if not live:
        die("sessions.json 无活跃会话")
    live.sort(reverse=True)
    _, key, s = live[0]
    print(f"[selftest] 目标会话：{key}")
    log = locate_log(s["sessionId"], s.get("cwd") or "")
    print(f"[selftest] 1. 物理日志定位 OK：{log}")
    events = read_events(log)
    head = events[0] if events else {}
    assert head.get("type") == "session" and head.get("id") == s["sessionId"], \
        f"日志头与会话不符：{head.get('id')}"
    print("[selftest] 2. 日志头 sessionId 一致 OK")
    user_rows = [e for e in events if classify(e)[0] == "user"]
    noise_rows = [e for e in events if classify(e)[0] == "noise"]
    asst_rows = [e for e in events if classify(e)[0] == "assistant"]
    print(f"[selftest] 3. 分类统计：user={len(user_rows)} assistant={len(asst_rows)} "
          f"noise={len(noise_rows)}（噪声 kind：{sorted({classify(e)[1] for e in noise_rows})}）")
    # audit-read 复放：输出里不允许出现噪声文本（取任一噪声条正文片段反查）
    ns = argparse.Namespace(session=s["sessionId"], limit=50)
    out = json.loads(subprocess.run(
        [sys.executable, __file__, "audit-read", "--session", ns.session,
         "--limit", "50"], capture_output=True, text=True).stdout)
    texts = " ".join(m["text"] for m in out["messages"])
    noise_leak = [e for e in noise_rows
                  if text_of((e.get("data") or {}).get("content") or "")[:60]
                  and text_of((e.get("data") or {}).get("content") or "")[:60] in texts]
    assert not noise_leak, f"audit-read 混入噪声 {len(noise_leak)} 条（#13 类回归）"
    print(f"[selftest] 4. audit-read 零噪声混入 OK（复放 {len(out['messages'])} 条）")
    if user_rows:
        needle = text_of((user_rows[0].get("data") or {}).get("content") or "")[:12]
        if needle:
            rc = subprocess.run([sys.executable, __file__, "verify", "--session",
                                 s["sessionId"], "--needle", needle],
                                capture_output=True, text=True).returncode
            assert rc == 0, f"verify 未命中该会话真实用户消息 {needle!r}"
            print(f"[selftest] 5. verify 对暗号 OK（needle={needle!r}）")
    print("✅ selftest 全部通过")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", metavar="<子命令>")

    p = sub.add_parser("locate", help="sessionId → 物理日志路径")
    p.add_argument("--session", required=True)
    p.set_defaults(func=cmd_locate)

    p = sub.add_parser("scan", help="事件流水（默认全部消息+噪声）")
    p.add_argument("--session", required=True)
    p.add_argument("--kind", default="msg",
                   choices=["msg", "user", "assistant", "noise", "other", "all"])
    p.add_argument("--grep", help="正文包含过滤")
    p.add_argument("--last", type=int, help="只看最后 N 条")
    p.add_argument("--width", type=int, default=100, help="正文截断宽度")
    p.set_defaults(func=cmd_scan)

    p = sub.add_parser("verify", help="对暗号：关键词定位送达证据")
    p.add_argument("--session", required=True)
    p.add_argument("--needle", required=True)
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("audit-read", help="重放 crossbot_read 过滤规则（回归探针）")
    p.add_argument("--session", required=True)
    p.add_argument("--limit", type=int, default=20)
    p.set_defaults(func=cmd_audit_read)

    sub.add_parser("selftest", help="只读自检（最近活跃会话）").set_defaults(func=cmd_selftest)

    a = ap.parse_args()
    if not getattr(a, "cmd", None):
        ap.print_help()
        return 1
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())

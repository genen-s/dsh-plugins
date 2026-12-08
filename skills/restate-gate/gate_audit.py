#!/usr/bin/env python3
"""gate_audit.py — 复述门离线审计（读 DSH 会话日志，不参与运行期）。

用法：
  python3 tools/gate_audit.py                     # 当前工作区最近一次会话
  python3 tools/gate_audit.py --last 5            # 最近 5 次会话
  python3 tools/gate_audit.py --session <path>    # 指定 session.v4.jsonl.zstd
  python3 tools/gate_audit.py --since 2026-10-26  # 只统计某天之后的记录（按本机时间）

判定规则（AGENTS.md §0）：
  命中写盘类工具（write / edit，或 bash 里出现 > 重定向、rm、mv、sed -i、tee、git push、cp）
  且该 tool/call 之前、同一轮内的 assistant 文本里没有「【我的理解】」→ 记一次违规。

输出：一行汇总 + 违规清单（时间｜工具｜目标｜所在轮次）。
退出码：0 无违规；1 有违规（可用于 CI/定时任务）。
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime

MARK = "【我的理解】"
WRITE_TOOLS = {"write", "edit", "multi_edit", "notebook_edit"}
BASH_WRITE = re.compile(
    r"(^|[^0-9])>\s*[^&/\s]|>>(?!\s*/dev/null)|\brm\s+|\bmv\s+|\bcp\s+|\bsed\s+-i|\btee\s+|\bgit\s+push|\bchmod\s+"
)
NOISE = re.compile(r"\s2?>/dev/null|\s2>&1|\s&>/dev/null")
SESS_ROOT = os.path.expanduser("~/.dsh/sessions")

def slug_of(cwd: str) -> str:
    """按 DSH 的命名规则把路径编码成会话目录名：
    '/'→'-'，非 ASCII 字符→'~XXXX'（连续字符自然拼接），首尾各补一个 '-'。"""
    out = []
    for ch in cwd.rstrip("/"):
        if ch == "/":
            out.append("-")
        elif ord(ch) < 128:
            out.append(ch)
        else:
            out.append("~%04X" % ord(ch))
    body = "".join(out)
    return ["-" + body + "--", "-" + body + "-"]

def candidate_dirs(cwd: str):
    """优先用精确 slug；不存在再退回 basename 粗筛（精确性靠日志首行 cwd 校验）。"""
    for slug in slug_of(cwd):
        exact = os.path.join(SESS_ROOT, slug)
        if os.path.isdir(exact):
            return [exact]
    base = os.path.basename(cwd.rstrip("/"))
    return glob.glob(os.path.join(SESS_ROOT, "*" + base + "*"))

def session_cwd(path: str):
    """读会话日志首行取 cwd。"""
    try:
        for ev in open_lines(path):
            if ev.get("type") == "session":
                return ev.get("cwd")
            break
    except Exception:
        return None
    return None

def open_lines(path: str, tail: int = 0):
    """逐行产出事件；tail>0 时只取末尾 N 行（大日志提速）。"""
    if path.endswith(".zstd"):
        cmd = ["zstd", "-dc", path]
        if tail:
            p1 = subprocess.Popen(cmd, stdout=subprocess.PIPE)
            p2 = subprocess.Popen(["tail", "-n", str(tail)], stdin=p1.stdout, stdout=subprocess.PIPE)
            p1.stdout.close()
            text = p2.communicate()[0].decode("utf-8", "replace")
            p1.wait()
        else:
            proc = subprocess.run(cmd, capture_output=True)
            if proc.returncode != 0:
                raise SystemExit("zstd 解压失败: " + path)
            text = proc.stdout.decode("utf-8", "replace")
    else:
        text = open(path, encoding="utf-8", errors="replace").read()
        if tail:
            text = "\n".join(text.splitlines()[-tail:])
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue

def assistant_text(msg) -> str:
    content = (msg or {}).get("content")
    if isinstance(content, str):
        return content
    parts = []
    for block in content or []:
        if isinstance(block, dict) and block.get("type") == "text":
            parts.append(str(block.get("text", "")))
    return "\n".join(parts)

def audit(path: str, tail: int = 0):
    violations, calls, mark_turns = [], 0, 0
    turn = 0
    marked = False          # 本轮是否已出现复述标记
    for ev in open_lines(path):
        et = ev.get("type")
        data = ev.get("data") or {}
        if et in ("user/message", "user/input"):
            turn += 1
            marked = False
            continue
        if et == "turn/start":
            turn = data.get("turn", turn + 1)
            marked = False
            continue
        if et == "assistant/message":
            if MARK in assistant_text(data.get("message")):
                if not marked:
                    mark_turns += 1
                marked = True
            continue
        if et == "tool/call":
            name = str(data.get("name", ""))
            args = data.get("arguments") or ""
            try:
                parsed = json.loads(args) if isinstance(args, str) else (args or {})
            except json.JSONDecodeError:
                parsed = {}
            target = ""
            is_write = False
            if name in WRITE_TOOLS:
                is_write = True
                target = str(parsed.get("file_path") or parsed.get("path") or "")[:80]
            elif name == "bash":
                cmd = str(parsed.get("command", ""))
                if BASH_WRITE.search(NOISE.sub(" ", cmd)):
                    is_write = True
                    target = cmd.strip().replace("\n", " ")[:80]
            if not is_write:
                continue
            calls += 1
            if not marked:
                ts = ev.get("time", 0) / 1000
                violations.append((
                    datetime.fromtimestamp(ts).strftime("%H:%M:%S") if ts else "--:--:--",
                    name, target, turn,
                ))
    return calls, violations, mark_turns

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--session", help="指定 session.v4.jsonl.zstd 路径")
    ap.add_argument("--last", type=int, default=1, help="统计最近 N 次会话（默认 1）")
    ap.add_argument("--cwd", default=os.getcwd(), help="工作区（默认当前目录）")
    ap.add_argument("--tail", type=int, default=40000, help="只解析日志末尾 N 行（默认 40000，0=全量）")
    args = ap.parse_args()

    if args.session:
        files = [args.session]
    else:
        files = []
        for d in candidate_dirs(args.cwd):
            for f in glob.glob(os.path.join(d, "*", "session.v4.jsonl*")):
                if session_cwd(f) == args.cwd:
                    files.append(f)
        files = sorted(files, key=os.path.getmtime, reverse=True)[:args.last]
    if not files:
        print("未找到会话日志（cwd=", args.cwd, "）")
        return 2

    total_calls = total_viol = total_marked = 0
    print(f"{'会话':<28}{'写盘类调用':>10}{'含复述标记轮次':>14}{'违规':>6}")
    for f in files:
        calls, viol, marked = audit(f, args.tail)
        total_calls += calls; total_viol += len(viol); total_marked += marked
        print(f"{os.path.basename(os.path.dirname(f))[:28]:<28}{calls:>10}{marked:>14}{len(viol):>6}")
        for t, name, target, turn in viol:
            print(f"    ✗ {t}  turn={turn}  {name:<6} {target}")

    rate = (total_viol / total_calls * 100) if total_calls else 0
    print(f"\n合计：写盘类调用 {total_calls} 次，违规 {total_viol} 次（{rate:.0f}%），"
          f"带复述标记的轮次 {total_marked}")
    return 0 if total_viol == 0 else 1

if __name__ == "__main__":
    sys.exit(main())

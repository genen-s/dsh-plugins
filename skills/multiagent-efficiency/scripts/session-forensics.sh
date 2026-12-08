#!/usr/bin/env bash
# 用法: session-forensics.sh <session.v4.jsonl.zstd 路径>
# 输出: 跨度/事件类型/工具次数/compress 时间点/>90s 空档/retry 时间点
set -euo pipefail
LOG="${1:?用法: session-forensics.sh <session.v4.jsonl.zstd 路径>}"
command -v zstd >/dev/null || { echo "缺 zstd（系统包）"; exit 1; }
python3 - "$LOG" <<'PY'
import sys, json, subprocess, collections, datetime
proc = subprocess.Popen(["zstd", "-dc", sys.argv[1]], stdout=subprocess.PIPE, text=True)
evs = [json.loads(l) for l in proc.stdout if l.strip()]
if not evs:
    print("无事件（空日志或读取失败）"); raise SystemExit(1)
T = lambda e: e.get("time") or 0
ts = [t for t in map(T, evs) if t]
print("跨度:", datetime.datetime.fromtimestamp(min(ts)/1000), "→", datetime.datetime.fromtimestamp(max(ts)/1000))
print("事件类型:", dict(collections.Counter(e["type"] for e in evs).most_common(10)))
print("工具次数:", dict(collections.Counter((e.get("data") or {}).get("name") for e in evs if e["type"] == "tool/call").most_common(10)))
print("compress:", [datetime.datetime.fromtimestamp(T(e)/1000).strftime("%H:%M:%S")
                    for e in evs if e["type"] == "tool/call" and (e.get("data") or {}).get("name") == "compress"])
prev, gaps = None, []
for e in evs:
    t = T(e)
    if not t: continue
    if prev and t - prev > 90000: gaps.append(int((t - prev) / 1000))
    prev = t
print(">90s 空档:", gaps[-10:])
print("retry:", [datetime.datetime.fromtimestamp(T(e)/1000).strftime("%H:%M:%S") for e in evs if e["type"].startswith("llm/retry")])
PY

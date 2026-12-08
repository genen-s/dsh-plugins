#!/usr/bin/env python3
"""用法: check_redline.py redline_manifest.json
manifest: {"files": {path: sha256}, "zero_write_dirs": [dir], "allow_new_files": [path],
           "snapshot": {"<dir>": "snapshot_<dir>_开工前.txt"}}"""
import hashlib, json, os, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
sha = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
bad = []
for p, h in m["files"].items():
    if not os.path.exists(p): bad.append(f"missing: {p}")
    elif sha(p) != h: bad.append(f"changed: {p}")
for d in m.get("zero_write_dirs", []):
    snap = m.get("snapshot", {}).get(d)
    if not snap: continue
    before = set(open(snap, encoding="utf-8").read().split("\n"))
    now = {os.path.join(dp, f) for dp, _, fs in os.walk(d) for f in fs}
    new = {x for x in now if x and x not in before}
    extra = new - set(m.get("allow_new_files", []))
    if extra: bad.append(f"unexpected new files in {d}: {sorted(extra)[:5]}")
print("\n".join(bad) or "OK: 红线通过")
sys.exit(1 if bad else 0)

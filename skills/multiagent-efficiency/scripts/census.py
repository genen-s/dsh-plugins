#!/usr/bin/env python3
"""用法: census.py '<regex>' dir1 [dir2 ...]  → 每文件命中计数与行号"""
import os, re, sys
pat = re.compile(sys.argv[1]); roots = sys.argv[2:] or ["."]
EXCL = (".git", "node_modules", ".scratch", "_backup", "00_外发归档", "__pycache__")
for root in roots:
    for dp, _, fn in os.walk(root):
        if any(x in dp for x in EXCL): continue
        for f in sorted(fn):
            if not f.endswith((".md", ".txt", ".py", ".json", ".yml")): continue
            p = os.path.join(dp, f); hits = []
            for i, l in enumerate(open(p, encoding="utf-8", errors="replace"), 1):
                if pat.search(l): hits.append(i)
            if hits: print(f"{p}: {len(hits)} 处 -> {hits[:20]}")

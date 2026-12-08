#!/usr/bin/env python3
"""用法: check_diff.py <base> <new> '<白名单regex>' '[豁免新行区间 如 549-551,600]'
白名单语义：正文既有行的改动必须命中 regex；新增块用行号区间显式豁免并登记。"""
import difflib, re, sys
base, new = sys.argv[1], sys.argv[2]
wl = re.compile(sys.argv[3]); ex = sys.argv[4] if len(sys.argv) > 4 else ""
rng = [tuple(map(int, r.split("-"))) for r in ex.split(",") if r]
in_ex = lambda i: any(a <= i <= b for a, b in rng)
a = open(base, encoding="utf-8").read().split("\n")
b = open(new, encoding="utf-8").read().split("\n")
bad = []
for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b).get_opcodes():
    if tag == "equal": continue
    for j in range(j1, j2):
        if not wl.search(b[j]) and not in_ex(j + 1): bad.append((j + 1, b[j][:120]))
print("\n".join(f"L{n}: {t}" for n, t in bad) or "OK: 白名单外改动=0")
sys.exit(1 if bad else 0)

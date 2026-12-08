#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""给 md2pdf 出的 PDF 补书签（侧边栏目录）。
用法：python3 add_outline.py --input a.pdf --markdown a.md --output b.pdf
规则：md 的 ## 作一级、### 作二级、#### 作三级（各挂最近的上一级下）；页码按 pdftotext 逐页匹配标题文字定位。
依赖：pypdf、poppler(pdftotext)。
"""
import argparse, re, subprocess
from pypdf import PdfReader, PdfWriter

ap = argparse.ArgumentParser()
ap.add_argument('--input', required=True)
ap.add_argument('--markdown', required=True)
ap.add_argument('--output', required=True)
ap.add_argument('--skip', type=int, default=2, help='前 N 页是封面/目录，定位时跳过（默认 2）')
a = ap.parse_args()

heads = []
for L in open(a.markdown, encoding='utf-8').read().split('\n'):
    if L.startswith('#### '):
        heads.append((3, L[5:].strip()))
    elif L.startswith('### '):
        heads.append((2, L[4:].strip()))
    elif L.startswith('## '):
        heads.append((1, L[3:].strip()))

raw = subprocess.run(['pdftotext', a.input, '-'], capture_output=True, text=True).stdout
P = [re.sub(r'\s+', '', p) for p in raw.split('\f')]

def find(key):
    k = re.sub(r'\s+', '', re.sub(r'[*`│|]', '', key))
    for i in range(a.skip, len(P)):
        if k[:16] in P[i]:
            return i
    for i in range(len(P)):
        if k[:16] in P[i]:
            return i
    return 0

w = PdfWriter(clone_from=a.input)
if '/Outlines' in w._root_object:  # 输入已带书签时先清掉，防新旧叠加
    del w._root_object['/Outlines']
p1 = p2 = None
for lvl, h in heads:
    pg = find(h)
    if lvl == 1:
        p1 = w.add_outline_item(h, pg)
        p2 = None
    elif lvl == 2:
        p2 = w.add_outline_item(h, pg, parent=p1)
    else:
        w.add_outline_item(h, pg, parent=p2)
w.write(a.output)
n = len(PdfReader(a.output).outline)
print(f'outline 写入 {len(heads)} 条（顶层 {n}），输出 {a.output}')

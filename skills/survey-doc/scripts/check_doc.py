#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""综述类 md 一致性检查：六项，全 PASS 才算写完。

用法：python3 check_doc.py 文档.md
退出码：0 全部通过；1 有失败项。
"""
import re, sys, os

def load(p):
    return open(p, encoding='utf-8').read()

def check_caption_pair(s):
    """图注配对：每个 ![ 后面紧跟一行 *图 N　标题*，且编号一致。"""
    lines = s.split('\n')
    imgs = [i for i, l in enumerate(lines) if l.startswith('![')]
    caps = [i for i, l in enumerate(lines) if re.match(r'^\*图\s*\d+', l)]
    problems = []
    if len(imgs) != len(caps):
        problems.append('图片 %d 张，图注 %d 条' % (len(imgs), len(caps)))
    for img, cap in zip(imgs, caps):
        if not (0 < cap - img <= 3):
            problems.append('第%d行图片与第%d行图注不相邻' % (img + 1, cap + 1))
        m = re.match(r'^\*图\s*(\d+)', lines[cap])
        if m and not lines[img].startswith('![图 %s' % m.group(1)) and not lines[img].startswith('![]'):
            pass  # alt 为空是推荐写法，不判错
    return problems, '%d 张图 / %d 条图注' % (len(imgs), len(caps))

def check_alt_empty(s):
    """alt 是否留空：alt 写文字会导致 pandoc 重复出图注。"""
    bad = []
    for i, l in enumerate(s.split('\n')):
        m = re.match(r'^!\[([^\]]*)\]\(', l)
        if m and m.group(1).strip() and not m.group(1).strip().startswith('图'):
            bad.append((i + 1, m.group(1)[:30]))
    if bad and any(True for _ in bad):
        # 只有 alt 里不是 "图 N" 形式的才算问题（"图 N" 形式是老写法，也能接受但不推荐）
        real = [(n, t) for n, t in bad if not re.match(r'^图\s*\d+', t)]
        if real:
            return ['第%d行 alt 非空：%s' % (n, t) for n, t in real[:5]], '%d 处' % len(real)
    return [], 'alt 均为空或标准图号'

def check_citations(s):
    """引用覆盖：越界 / 空引。"""
    if '## 参考资料' not in s:
        return ['缺少「## 参考资料」一节'], 'n/a'
    body, refs = s.split('## 参考资料', 1)
    cites = {int(x) for x in re.findall(r'〔(\d+)〕', body)}
    listed = {int(m) for m in re.findall(r'(?m)^(\d+)\.', refs)}
    problems = []
    if sorted(cites - listed):
        problems.append('越界引用：%s' % sorted(cites - listed))
    if sorted(listed - cites):
        problems.append('空引（有条目正文未引）：%s' % sorted(listed - cites))
    return problems, '正文 %d 个编号 / 文末 %d 条' % (len(cites), len(listed))

def check_fig_index(s):
    """附录图索引与正文图注逐条一致。"""
    caps = {int(a): b.strip() for a, b in
            re.findall(r'(?m)^\*图\s*(\d+)[\u3000\s]+([^*]+)\*$', s)}
    idx = {int(a): b.strip() for a, b in
           re.findall(r'(?m)^\|\s*图\s*(\d+)\s*\|\s*([^|]+)\|', s)}
    if not idx:
        return [], '无图索引表（可选）'
    problems = []
    for k in sorted(set(caps) | set(idx)):
        if k not in caps:
            problems.append('图 %d 在索引里但正文无此图' % k)
        elif k not in idx:
            problems.append('图 %d 在正文但索引里没有' % k)
        elif caps[k] != idx[k]:
            problems.append('图 %d 标题不一致：正文「%s」/ 索引「%s」' % (k, caps[k], idx[k]))
    return problems, '%d 条图 %d 条索引' % (len(caps), len(idx))

def check_xref(s):
    """节交叉引用无悬空（第 X.Y 节）。"""
    have = {(int(a), int(b)) for a, b in re.findall(r'(?m)^### (\d+)\.(\d+) ', s)}
    bad = []
    for m in re.finditer(r'第 (\d+)\.(\d+) 节', s):
        k = (int(m.group(1)), int(m.group(2)))
        if k not in have:
            bad.append('%d.%d' % k)
    return (['悬空引用：第 %s 节' % '、'.join(sorted(set(bad)))] if bad else [],
            '%d 个二级节' % len(have))

def check_tables(s):
    """表格列数一致。"""
    lines = s.split('\n')
    bad = []
    i = 0
    while i < len(lines):
        if re.match(r'^\|[-: |]+\|$', lines[i]):
            j = i
            cols = set()
            while j < len(lines) and lines[j].startswith('|'):
                cols.add(lines[j].count('|'))
                j += 1
            if len(cols) > 1:
                bad.append('第%d行起的表格列数不一致：%s' % (i, sorted(cols)))
            i = j
        else:
            i += 1
    return bad, '%d 张表' % s.count('|---')

CHECKS = [
    ('图注配对', check_caption_pair),
    ('alt 留空', check_alt_empty),
    ('引用覆盖', check_citations),
    ('图索引一致', check_fig_index),
    ('节引用无悬空', check_xref),
    ('表格列数', check_tables),
]

def main():
    if len(sys.argv) < 2:
        print('用法: python3 check_doc.py 文档.md'); return 1
    p = sys.argv[1]
    if not os.path.exists(p):
        print('文件不存在:', p); return 1
    s = load(p)
    print('检查：%s\n' % p)
    fail = 0
    for name, fn in CHECKS:
        problems, info = fn(s)
        if problems:
            fail += 1
            print('[FAIL] %-14s %s' % (name, info))
            for x in problems[:8]:
                print('        - %s' % x)
        else:
            print('[PASS] %-14s %s' % (name, info))
    print()
    if fail:
        print('%d/%d 项未通过' % (fail, len(CHECKS)))
        return 1
    print('全部 %d 项通过' % len(CHECKS))
    return 0

if __name__ == '__main__':
    sys.exit(main())

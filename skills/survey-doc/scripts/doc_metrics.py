#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""综述类 md 体量与节奏统计：字数、图数、表数、每节节奏、图字号。

用法：python3 doc_metrics.py 文档.md [图片目录]
"""
import re, sys, os, glob

def hanzi(t):
    return len(re.findall(r'[\u4e00-\u9fff]', t))

def main():
    if len(sys.argv) < 2:
        print('用法: python3 doc_metrics.py 文档.md [图片目录]'); return 1
    p = sys.argv[1]
    s = open(p, encoding='utf-8').read()
    lines = s.split('\n')
    print('文件：%s\n' % p)
    body, _, refs = s.partition('## 参考资料')
    print('总字数（汉字）  %6d' % hanzi(s))
    print('正文（不含参考资料） %6d' % hanzi(body))
    print('图片            %6d' % body.count('![](figs/'))
    print('表格            %6d' % s.count('|---'))
    print('引用标注        %6d' % len(re.findall(r'〔\d+〕', body)))
    print()
    # 每节节奏
    heads = [(i + 1, l) for i, l in enumerate(lines) if re.match(r'^#{2,3}\s', l)]
    print('%-34s %7s %4s %4s %4s' % ('节', '汉字', '段', '图', '表'))
    print('-' * 60)
    for k, (ln, h) in enumerate(heads):
        end = heads[k + 1][0] - 1 if k + 1 < len(heads) else len(lines)
        seg = '\n'.join(lines[ln:end])
        paras = [x for x in seg.split('\n\n') if x.strip() and not x.strip().startswith(('|', '!', '-', '*', '>', '#'))]
        print('%-34s %7d %4d %4d %4d' % (
            re.sub(r'^#+\s*', '', h)[:32], hanzi(seg), len(paras),
            seg.count('![](figs/'), seg.count('|---')))
    # 图字号（可选）
    if len(sys.argv) > 2:
        d = sys.argv[2]
        print()
        print('%-22s %8s %8s' % ('图', '画布宽', '印刷pt'))
        print('-' * 42)
        try:
            from PIL import Image
        except ImportError:
            print('（未装 PIL，跳过图字号）'); return 0
        import re as _re
        for f in sorted(glob.glob(os.path.join(d, '*.png'))):
            w, _h = Image.open(f).size
            w = w // 2  # 2x 渲染
            svg = f[:-4] + '.svg'
            mn = 13.0
            if os.path.exists(svg):
                fs = [float(x) for x in _re.findall(r'font-size="([0-9.]+)"', open(svg, encoding='utf-8').read())]
                if fs: mn = min(fs)
            pt_ = mn * 660 * 0.75 / w
            flag = '!!' if pt_ < 9 else ('! ' if pt_ < 10 else '  ')
            print('%s%-20s %8d %8.1f' % (flag, os.path.basename(f), w, pt_))
    return 0

if __name__ == '__main__':
    sys.exit(main())

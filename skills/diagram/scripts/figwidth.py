#!/usr/bin/env python3
"""量 PDF 里每张图的印刷宽度，判断"看不看得清"。

用法：
    python3 figwidth.py out.pdf                    # 列出每张图
    python3 figwidth.py out.pdf --filter 2000      # 只报大图（默认）
    python3 figwidth.py out.pdf --json             # 机器可读

为什么需要它：
    用户说"图不清楚"时，肉眼看 pdftoppm 截图是判断不出来的——截图尺寸跟着
    页面一起缩放，432pt 和 754pt 的图看起来差不多大。真正的判据是**图在纸面
    上的物理宽度**：横版页可印 ~795pt、竖版页可印 ~527pt（A4 扣 9–14mm 边距）。
    低于这两个数的图，要么被 CSS 压过（sqrt pandoc 的 body{max-width:36em}），
    要么被页高限死（近方图放横版页）。

判据：
    - 印刷宽 / 该页方向的可印宽 ≥ 0.95 → 撑满 ✅
    - 0.7–0.95                        → 偏窄 ⚠（查是否被 max-height 限死）
    - < 0.7                           → 明显偏窄 ❌（查 body max-width 陷阱）

配套的「印刷字号」算式（见 SKILL.md §2.5）：
    实际印刷字号(pt) = 最小 fontsize × 可印宽度 / 图物理宽度
"""
import argparse
import json
import re
import subprocess
import sys

# A4 尺寸与常见页边距（pt）
A4_W, A4_H = 595.276, 841.89
# 可印区：按 9mm 页边距算（本例实测值）；边距更大时按比例下调
PRESSABLE = {
    'landscape': (791, 573),   # 宽, 高
    'portrait': (544, 700),
}


def page_sizes(pdf):
    """返回 {页码: (宽, 高)}，单位 pt。"""
    out = subprocess.run(['pdfinfo', '-f', '1', '-l', '9999', pdf],
                         capture_output=True, text=True).stdout
    sizes = {}
    for m in re.finditer(r'Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts', out):
        sizes[int(m.group(1))] = (float(m.group(2)), float(m.group(3)))
    return sizes


def images(pdf):
    """返回 [{page, px_w, px_h, dpi_w, dpi_h, print_w, print_h}]。"""
    out = subprocess.run(['pdfimages', '-list', pdf],
                         capture_output=True, text=True).stdout
    rows = []
    for line in out.splitlines()[2:]:
        f = line.split()
        if len(f) < 14:
            continue
        try:
            page = int(f[0])
            px_w, px_h = int(f[3]), int(f[4])
            dpi_w = int(f[12])
        except ValueError:
            continue
        if dpi_w <= 0:
            continue
        rows.append({
            'page': page,
            'px': f'{px_w}x{px_h}',
            'px_w': px_w,
            'px_h': px_h,
            'dpi': dpi_w,
            'print_w': round(px_w / dpi_w * 72, 1),
            'print_h': round(px_h / dpi_w * 72, 1),
        })
    return rows


def classify(img, sizes):
    """给出方向、可印宽、占宽比与判定。"""
    w, h = sizes.get(img['page'], (A4_W, A4_H))
    orient = 'landscape' if w > h else 'portrait'
    avail_w, avail_h = PRESSABLE[orient]
    ratio = img['print_w'] / avail_w
    if ratio >= 0.95:
        verdict = '✅ 撑满'
    elif ratio >= 0.70:
        verdict = '⚠ 偏窄'
    else:
        verdict = '❌ 明显偏窄'
    # 若高度也接近可印高，说明是被页高限死（近方图），不是被 CSS 压
    hint = ''
    if ratio < 0.95 and img['print_h'] >= avail_h * 0.95:
        hint = '（被页高限死，应换页方向）'
    return orient, avail_w, ratio, verdict, hint


def main():
    ap = argparse.ArgumentParser(description='量 PDF 图的实际印刷宽度')
    ap.add_argument('pdf')
    ap.add_argument('--filter', type=int, default=2000,
                    help='只报长边像素超过此值的图（默认 2000，滤掉图标/装饰）')
    ap.add_argument('--json', action='store_true', help='输出 JSON')
    args = ap.parse_args()

    sizes = page_sizes(args.pdf)
    rows = [i for i in images(args.pdf) if max(i['px_w'], i['px_h']) >= args.filter]

    if not rows:
        print(f'{args.pdf}: 没找到长边 ≥{args.filter}px 的图（真没有图？还是都是小图标？）')
        return 0

    result = []
    for img in rows:
        orient, avail_w, ratio, verdict, hint = classify(img, sizes)
        result.append({**img, 'orient': orient, 'avail_w': avail_w,
                       'ratio': round(ratio, 3), 'verdict': verdict, 'hint': hint})

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    print(f'%-6s %-13s %-6s %-10s %-8s %-7s %s' % (
        '页', '像素', 'dpi', '印刷宽pt', '占可印宽', '方向', '判定'))
    print('-' * 78)
    for r in sorted(result, key=lambda r: r['ratio']):
        print('%-6d %-13s %-6d %-10.0f %-8.0f%% %-7s %s%s' % (
            r['page'], r['px'], r['dpi'], r['print_w'],
            r['ratio'] * 100, '横' if r['orient'] == 'landscape' else '竖',
            r['verdict'], r['hint']))

    ok = sum(1 for r in result if r['ratio'] >= 0.95)
    print(f'\n共 {len(result)} 张，撑满 {ok} 张。')
    if ok < len(result):
        print('偏窄的三步修法（按性价比）：')
        print('  1. 查 pandoc 内嵌 body{max-width:36em} —— 打印 12pt 下等于 432pt，会锁死图宽')
        print('  2. 近方图（宽高比 0.8–1.3）换竖版页；扁图（>1.4）用横版页')
        print('  3. 砍掉 {rank=same} 的多节点同行 —— 一行 4 个节点能把画布拉宽 5 倍')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""图示风格审计：给一批 SVG/PNG，按 survey-doc 4.5 的风格约束打分。

用法：python3 fig_style_audit.py <目录> [--disp 660]
检查：色相数 / 圆角 / 线宽 / 最小字号 / 画布宽 / 印刷字号 / 禁用元素（渐变阴影）
"""
import re, os, sys, glob, collections

# 允许的语义色（fill / stroke 都从这里取）
ALLOWED = {
    # 定功能
    '#eef4fb', '#4a7fb5', '#16324f',
    # 可编程
    '#eaf7ee', '#4a9d6a', '#17402b',
    # 状态
    '#fdf6e3', '#b8952e', '#4d3a0a',
    # 判决
    '#fdeee6', '#b8622a', '#5e2708',
    # 外部
    '#f2f0f8', '#7a6ea8', '#2b2249',
    # 红线
    '#fff5f5', '#c00000', '#6e0000',
    # 总标题 / 中性
    '#e8eef6', '#2f5d8a', '#12263a',
    '#ffffff', '#8a8a8a', '#222222',
    '#8fa9c4', '#f7f9fc', '#c3cfdb',
    '#dcecd0', '#fdf0dc',  # 矩阵格子底
}

W_MIN, W_MAX = 430, 700     # 画布宽甜区（下限放宽，避免误杀窄图）
FS_MIN = 12.0               # 最小字号
PT_MIN = 10.0               # 印刷字号
RX_EXPECT = {'4', '6'}      # 允许的圆角
SW_EXPECT = {'0.5', '1.2', '1.4', '1.5', '1.6', '1.7'}


def audit_svg(path, disp=660):
    s = open(path, encoding='utf-8').read()
    problems = []
    m = re.search(r'width="(\d+)"', s)
    H = re.search(r'height="(\d+)"', s)
    if not m:
        return None, ['无法读取画布宽']
    W = int(m.group(1)); Hh = int(H.group(1)) if H else 0
    fonts = [float(x) for x in re.findall(r'font-size="([0-9.]+)"', s)]
    minfs = min(fonts) if fonts else 0
    pt = minfs * disp * 0.75 / W if W else 0
    cols = {c.lower() for c in re.findall(r'(?:fill|stroke)="(#[0-9a-fA-F]{3,6})"', s)}
    bad_cols = sorted(cols - ALLOWED)
    rx = set(re.findall(r'rx="([0-9.]+)"', s))
    sw = set(re.findall(r'stroke-width="([0-9.]+)"', s))
    if '<linearGradient' in s or '<radialGradient' in s:
        problems.append('用了渐变')
    if '<filter' in s:
        problems.append('用了滤镜/阴影')
    if W > W_MAX:
        problems.append('画布过宽 %d（上限 %d）' % (W, W_MAX))
    if minfs and minfs < FS_MIN:
        problems.append('最小字号 %.1f < %.1f' % (minfs, FS_MIN))
    if pt and pt < PT_MIN - 0.06:   # 容差：显示四舍五入到 10.0 的不算失败
        problems.append('印刷字号 %.1fpt < %.1fpt' % (pt, PT_MIN))
    if bad_cols:
        problems.append('越界颜色 %s' % bad_cols[:4])
    bad_rx = rx - RX_EXPECT
    if bad_rx:
        problems.append('圆角不规范 %s' % sorted(bad_rx))
    bad_sw = sw - SW_EXPECT
    if bad_sw:
        problems.append('线宽不规范 %s' % sorted(bad_sw))
    info = dict(W=W, H=Hh, minfs=minfs, pt=pt, colors=len(cols))
    return info, problems


def audit_png_only(d, disp=660, assume_minfs=12.0):
    """只有 PNG 时：只能审计画布宽与印刷字号（按 2x 渲染反推画布宽）。"""
    pngs = sorted(glob.glob(os.path.join(d, '*.png')))
    if not pngs:
        print('目录下既没有 .svg 也没有 .png'); return 1
    try:
        from PIL import Image
    except ImportError:
        print('PNG 模式需要 PIL'); return 1
    print('仅 PNG 模式：审计 %d 张，假设最小字号 %.1f（可用 --minfs 指定）\n' % (len(pngs), assume_minfs))
    print('%-26s %6s %8s %8s  %s' % ('文件', '画布宽', '最小字号', '印刷pt', '结论'))
    print('-' * 70)
    fails = 0
    for f in pngs:
        W = Image.open(f).size[0] // 2
        pt = assume_minfs * disp * 0.75 / W
        problems = []
        if W > W_MAX:
            problems.append('画布过宽 %d' % W)
        if pt < PT_MIN - 0.06:
            problems.append('印刷字号 %.1fpt' % pt)
        if problems: fails += 1
        print('%-26s %6d %8.1f %8.1f  %s' % (os.path.basename(f), W, assume_minfs, pt,
              'PASS' if not problems else 'FAIL ' + '; '.join(problems)))
    print()
    print('%d/%d 张未通过' % (fails, len(pngs)) if fails else '全部 %d 张通过' % len(pngs))
    return 1 if fails else 0


def main():
    if len(sys.argv) < 2:
        print('用法: python3 fig_style_audit.py <图片目录> [--disp 660]'); return 1
    d = sys.argv[1]
    disp = 660
    if '--disp' in sys.argv:
        disp = int(sys.argv[sys.argv.index('--disp') + 1])
    if '--minfs' in sys.argv:
        pass
    svgs = sorted(glob.glob(os.path.join(d, '*.svg')))
    if not svgs:
        return audit_png_only(d, disp)
    print('审计 %d 个 SVG，版面宽 %dpx\n' % (len(svgs), disp))
    print('%-26s %6s %6s %6s %6s  %s' % ('文件', '画布宽', '最小字号', '印刷pt', '色数', '结论'))
    print('-' * 84)
    fails = 0
    for f in svgs:
        info, problems = audit_svg(f, disp)
        if info is None:
            print('%-26s  %s' % (os.path.basename(f), '; '.join(problems))); fails += 1; continue
        mark = 'PASS' if not problems else 'FAIL'
        if problems: fails += 1
        print('%-26s %6d %8.1f %7.1f %6d  %s' % (
            os.path.basename(f), info['W'], info['minfs'], info['pt'], info['colors'], mark))
        for p in problems:
            print('%-26s   - %s' % ('', p))
    print()
    if fails:
        print('%d/%d 张未通过风格审计' % (fails, len(svgs)))
        return 1
    print('全部 %d 张通过风格审计' % len(svgs))
    return 0


if __name__ == '__main__':
    sys.exit(main())

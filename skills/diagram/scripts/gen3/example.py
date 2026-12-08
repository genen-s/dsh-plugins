# -*- coding: utf-8 -*-
"""最小可跑示例：复制改就是新图。

跑法：
    python3 example.py            # 输出 /tmp/gen3_demo.svg / .png
    python3 example.py out        # 换前缀

判读回显：canvas 后面那个 pt 是印刷字号（按嵌入 660px 宽折算）。
低于 10 就收窄画布重排，不要缩字号——见 SKILL.md §三。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen3 import B, render, shot, pt

PREFIX = sys.argv[1] if len(sys.argv) > 1 else "/tmp/gen3_demo"

# 根节点就是整张图的外框：给它 title 和 kind="hub"，图标题就有了。
root = B("root", title="一张图的总标题写在这里", dir="h", pad=16, gap=26,
         fs=16, kind="hub", children=[
    B("nic", dir="v", title="网卡芯片", kind="fix", pad=12, gap=8, children=[
        B("mac", "MAC / DMA", "fix", w=150, h=46),
        B("cc", "CC 判决单元", "judge", w=150, h=46),
        B("qp", "QP 上下文表", "store", w=150, h=46),
    ]),
    B("host", dir="v", title="主机", kind="ext", pad=12, gap=8, children=[
        B("agent", "CC agent", "prog", w=150, h=46),
    ]),
])

edges = [
    # 竖向短边：标签自动落在中点会压住框线，用 lx/ly 挪到右侧
    dict(f="cc", t="qp", so="b", si="t", lx=0, ly=0, label="", lcolor="#b8622a"),
    dict(f="agent", t="cc", so="l", si="r", label="下发策略", dashed=True,
         lcolor="#7a6ea8"),
]
# 上面那条竖向边不要标签，真正要演示的是跨容器的虚线边；
# 如果确实要加标签，写在 label= 里并给 lx/ly 指定坐标即可。

svg, png = PREFIX + ".svg", PREFIX + ".png"
W, H = render(root, edges, svg, pad=26)
print("canvas %dx%d  印刷字号 pt = %.1f" % (W, H, pt(W, 14)))
shot(svg, png, scale=2)
print("wrote", png)

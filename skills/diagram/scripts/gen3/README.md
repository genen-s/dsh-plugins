# gen3 — 声明式模块级框图生成器

写一棵树（谁是谁的子节点、横排还是竖排），坐标由它算；渲染成 SVG 后用 Chrome 栅格化成 2 倍 PNG。
规格与硬规矩见 `../../SKILL.md` §三。

## 跑

```bash
python3 example.py /tmp/demo        # 出 /tmp/demo.svg 与 /tmp/demo.png
# canvas 458x313  印刷字号 pt = 15.1
```

## 三个入口

| 入口 | 作用 |
|---|---|
| `B(key, label, kind, ...)` | 一个框；有 `children` 就是容器 |
| `render(root, edges, svg, pad=26)` | 自算布局与走线，写 SVG，返回 `(W, H)` |
| `pt(canvas_w, fs, disp=660)` | 印刷字号：低于 10 就收窄画布重排，不是缩字号 |

## 依赖

- Python 3 + Pillow（量真字宽，决定折行与框宽）
- Noto Sans CJK：`/usr/share/fonts/opentype/noto/NotoSansCJK-{Regular,Bold}.ttc`
- `google-chrome`（每次截图用独立 `--user-data-dir`，否则可能拿到旧图）

## 它不擅长什么

跨容器避让。自动走线只保证不穿过两端框；中间隔着别的框时，要手工给 `gutter` / `channel` / `pts`。
交叉连线多、需要自动避让的图，用 draw.io 或 Graphviz。

---
name: diagram
description: 画图与出图的统一入口——先按用途选对工具（Graphviz 画流程/数据流/时序，draw.io 画硬件框图与精确摆位图，gen3 声明式生成器画可反复重排的同源框图，archify 画网页可交互图），再按模板写源码、渲染 PNG、按「印刷字号」而非像素判断可读性、逐轮目视核对，最后把图正确嵌进 Markdown/PDF（含宽图横排整页、横版图页撑满可印宽）。凡任务要画流程图、数据流图、状态图、架构框图、方案对比图，或要把图放进 md/报告/PDF、用户抱怨「图看不清」时用。
whenToUse: 要画流程图/数据流图/状态机图/时序图；要画方案对比图或空白分析图；要把一张图放进 Markdown、报告或 PDF；图太宽在 A4 里看不清；用户说「图都太不清楚」「字太小」；图渲染出来文字溢出、连线穿框、箭头接错；不确定该用 Graphviz 还是 draw.io
---

# 画图与出图

## 一句话

先选工具再动手：**流程与数据流用 Graphviz，一次性硬件框图用 draw.io，十几张要反复重排的同源框图用 gen3，要交互用 archify**；渲染完必须自己看图，不看图不算画完。

## 一、选型表

| 要画的东西 | 用什么 | 为什么 |
|---|---|---|
| 流程、数据流、状态迁移、时序、方案对比、空白分析 | **Graphviz `dot`** | 源码是纯文本，改几行就重排；自动布局不会压字 |
| 硬件模块框图、RTL 例化层级、需要精确坐标的接口图 | **draw.io** | 嵌套框表达层级、通道要绕开方框，自动布局做不了 |
| 十几张同源框图、结构要反复增删、每张都要算印刷字号 | **gen3 生成器**（§三） | 声明式写树、坐标算出来；改结构只改一行，改完自动回显印刷 pt |
| 要能点、能切主题、要嵌网页 | **archify** 技能 | 输出独立 HTML，带暗色/亮色与导出 |
| 只是文档里的小示意 | Graphviz，字号调大 | 别为一张小图引 draw.io |

判断口径两条：**这张图需要我指定每个框的坐标吗？**（不需要 → Graphviz）**同一批图要改几轮？**（三轮以上且十张以上 → gen3，否则 draw.io）。

## 二、Graphviz

### 2.1 骨架（复制改）

```dot
digraph G {
  graph [rankdir=TB, fontname="AR PL UMing CN", bgcolor="white",
         pad=0.20, nodesep=0.42, ranksep=0.34, newrank=true, compound=true];
  node  [shape=box, style="rounded,filled", fontname="AR PL UMing CN",
         fontsize=11.5, fillcolor="#EAF2FB", color="#4A78A8", penwidth=1.3,
         margin="0.14,0.09"];
  edge  [fontname="AR PL UMing CN", fontsize=9.5, color="#8a97a5", penwidth=1.25];
  ...
}
```

三行 `graph`/`node`/`edge` 必须都指定 `fontname`，**只写一处中文会变方框**。中文字体在本机可用：

- `"AR PL UMing CN"`（宋体，报告正文配它）— `/usr/share/fonts/truetype/arphic/uming.ttc`
- `"Noto Sans CJK SC"`（黑体，屏幕配它）

### 2.2 配色五类

| 用途 | 填充 | 描边 |
|---|---|---|
| 主流程 / 现状 | `#EAF2FB` | `#4A78A8` |
| 新增 / 关键 / 正确 | `#E3F4E3` | `#4B8B4B` |
| 起点 / 输入 / 待办 | `#FFF6DA` | `#C9A227` |
| 风险 / 反向 / 异常 | `#FBE3E3` | `#B85C5C` |
| 注记 / 未述及 / 旁支 | `#F2F2F2` | `#9A9A9A`（配 `style=dashed`） |

一张图只用这五类，**颜色跟含义走，不跟重要性走**。

### 2.3 排版四招

1. **逐行对齐**：`{rank=same; a; b;}` 每个节点单独一行写，比一行挤四个好控。
   **一行最多 2–3 个节点。** 一个 `{rank=same; A; B; C; D;}` 能把画布宽度拉宽 5–10 倍（实测 2444px 的图因为四节点同行，画布干到 13000px），代价见 §2.5：图宽翻 5 倍 = 印刷字号缩到 1/5。该拆成 `{rank=same; A; B;}` + `{rank=same; C; D;}` 两行，或改 `rankdir=LR` 换方向。
2. **分组**：`subgraph cluster_x { label="…"; ... }` 画左右两个主体（发送节点 / 接收节点）。跨簇连线要 `compound=true` 并加 `ltail=cluster_x, lhead=cluster_y`，否则线从簇边缘乱穿。
3. **让某条边不影响层级**：`constraint=false`（例如回执虚线）。
4. **宽度**：宁可 `rankdir=LR` 拉横，也不要把 20 个节点竖着排成一条线。

### 2.4 渲染

```bash
dot -Tpng -Gdpi=140 src/foo.dot -o foo.png
```

- **dpi 140** 是配 `fontsize=11.5` 的默认值：图宽 1200px 左右时铺满 A4 正文宽度、字约 8pt；图只有 700px 宽时会被放大约 11pt。两头都可读，所以不用改。
- 图要占满一页宽时 dpi 可以到 200，但字号别低于 11。
- `-Tsvg` 也可以，但本机没有 `rsvg-convert`/`cairosvg`/ImageMagick，SVG 转不了 PNG，**要 PNG 就直接出 PNG**。

批量重渲染放一个 `gen.sh`，用 `for d in src/*.dot` 循环，配 `case` 映射输出名，避免一张一张敲。

### 2.5 图看不清？先算印刷字号，别看像素

用户说「图太不清楚」，**第一反应不该是加 dpi**。像素数、300dpi 都不决定观感，决定观感的是这一条：

```
实际印刷字号(pt) = 最小 fontsize × 页面可印宽度 / 图在该页上的物理宽度
```

换句话说，**只看画布的宽高比和排版方向**，跟导出多少像素无关。实测过三种错误判断，全被推翻：

| 判断 | 结果 |
|---|---|
| 「分辨率不够，加 dpi」 | ❌ 2444px 宽的图放 180mm 页上，fontsize=9 实际只有 **2.5pt**（正文 9.5pt）——像素再多也是 2.5pt |
| 「把 fontsize 调大 3 倍」 | ❌ `图宽÷字号` 从 200 变 200，几乎不动——dot 的节点框和画布同比例放大，适应页宽后又缩回去 |
| 「换横版页就行」 | ⚠️ 方向对（可印宽 516→791pt，×1.53），但如果图本身宽高比极扁（如 11000×937），横版反而只剩 4pt |

**四种组合择优**：`rankdir ∈ {TB, LR}` × `页面 ∈ {竖版 A4, 横版 A4}`，算出四个印刷字号取最大。一段可复用的算法：

```python
from PIL import Image
import re
W, H = Image.open(png).size
F = min(float(x) for x in re.findall(r'fontsize *= *([\d.]+)', dot_src))  # 图里最小字号
# 可印区（扣 9mm 页边距）：竖版 544×700pt，横版 791×573pt
best = max(
    min(pw / (W / dpi * 25.4), ph / (H / dpi * 25.4))      # 折算出适应比例
    for pw, ph in [(544, 700), (791, 573)]
)
print('实际印刷字号 %.1fpt' % (F * best))
```

目标：**印刷字号 ≥ 正文的 1.2 倍**（正文 9.5pt ⇒ 图里最小字 ≥11pt）。低于这个数，读者就得眯眼，此时唯一的解法是**改图的结构**，不是改导出参数。

**真正有效的三步**（按性价比排序）：

1. **砍掉强制同行**（收益最大，常 5–9 倍）。`{rank=same; A; B; C; D;}` 是罪魁——四个节点挤一行，画布宽度直接翻 5 倍。拆成两行，或把「两行三列」改成「单列竖排」用 `[style=invis]` 串起来：
   ```dot
   r1 -> r1v -> r2 -> r2v -> r3 -> r3v [style=invis];
   ```
   实测：`{rank=same; T1;T2;T3;T4;}` → 拆两行，**6.7pt→11.3pt**；两行三列 → 单列，**6.9pt→12.6pt**。
2. **换图页方向**（1.5 倍）。宽高比 >1.4 的用横版，接近正方形的（0.8–1.3）**反而要用竖版**——横版的高度只剩 494pt，正方形图会被页高限死。
3. **缩短标签**。cluster 的 `label` 太长会把整个簇撑宽；能挪进图注的就挪。

改完必须重算一次字号并**再 `read_image` 看一眼**，别拿旧图判断。

## 三、声明式生成器 gen3（同一批图要反复重排时用）

### 3.1 什么时候该换它

判据是**改结构要花多久**。三件事同时成立就该用它：

1. **图的数量大、结构同源**——十几张以上，都是「容器里装模块、模块间走线」的同一种骨架；
2. **要反复重排**——内容每轮都在增删节点（补一节、删一段、换个说法），draw.io 里改结构等于手摆坐标；
3. **以印刷字号为验收指标**——每张图都要算 `印刷 pt = 最小字号 × 660 / 画布宽`，超宽就得收窄重排。

经验值：**10 张以上且改过三轮以上**，自研生成器的总成本就低于手摆坐标；只画一两张、坐标基本不变，用 draw.io 更划算。

### 3.2 骨架（复制改，能直接跑）

```python
# -*- coding: utf-8 -*-
import sys; sys.path.insert(0, "/home/s/.dsh/skills/diagram/scripts/gen3")
from gen3 import B, render, shot, pt

# 根节点就是整图外框：给 title 和 kind="hub"，图标题就有了。
root = B("root", title="一张图的总标题", dir="h", pad=16, gap=26,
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
    dict(f="cc", t="qp", so="b", si="t"),                 # 竖边，不写标签
    dict(f="agent", t="cc", so="l", si="r", label="下发策略",
         dashed=True, lcolor="#7a6ea8"),                  # 跨容器虚线边
]

W, H = render(root, edges, "/tmp/out.svg", pad=26)
print("canvas %dx%d  印刷 pt = %.1f" % (W, H, pt(W, 14)))
shot("/tmp/out.svg", "/tmp/out.png", scale=2)
```

这段就是 `scripts/gen3/example.py`，实测跑出 458×313、印刷 15.1pt。

三个入口，其余都是它们的参数：

| 入口 | 作用 | 要记住的 |
|---|---|---|
| `B(key, label, kind, ...)` | 一个框，有 `children` 就是容器 | `key` 在整棵树里**唯一**，连线靠它找节点（不支持 `父.子` 写路径） |
| `render(root, edges, out_svg)` | 自算布局 + 走线，写 SVG | 返回画布 `(W, H)` |
| `pt(canvas_w, fs)` | 换算印刷字号 | 低于 10 就该改布局，不是缩字号 |

### 3.3 节点的常用参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `kind` | `fix` | 语义色八档：`fix` 定功能 / `prog` 可编程 / `store` 状态 / `judge` 判决 / `ext` 外部 / `warn` 红线 / `hub` 总标题 / `none` 白底。**与 §2.2 的 Graphviz 五色是两套**，别混用 |
| `w` / `h` | 自动 | 不定就按文字量算；定了是**下限**，文字多了还会撑宽 |
| `fs` / `tfs` | 15 / max(12,fs) | 框内字号 / 容器标题字号 |
| `dir` / `gap` / `pad` | `"v"` / 8 / 10 | 子节点方向 / 子节点间距 / 容器内边距 |
| `title` | 无 | 容器标题，有它子节点整体下移 `tfs+10` |
| `minw` / `minh` | 0 | 强制最小尺寸（对齐同一行的几个框用） |
| `frame` | `True` | `False` 只做容器不画边框（纯分组用） |
| `dashed` / `lw` / `rx` | `False` / 1.2 / 6 | 虚线框 / 描边宽 / 圆角 |

### 3.4 连线的写法

```python
dict(
  f="起点 key", t="终点 key",      # 必填；key 是节点的唯一 key
  so="r", si="l",                 # 出口边 / 入口边：t b l r
  ft=0.5, tt=0.5,                 # 锚点在边上的位置 0–1；双向箭头错开成 0.3 / 0.7
  stub=12,                        # 出框后先直走多长再拐弯
  gutter=40,                      # 强制在 x 或 y=40 处竖/横拐（避让用）
  pts=[(x,y), ...],               # 直接给途经点，覆盖自动走线
  channel="left", choff=30,       # 走图最左/最右的外侧通道（跨大组的回路用）
  label="文字", lcolor="#b8622a", # 标签；不写 lx/ly 时自动取折线中点
  color="#4a7fb5", sw=1.4, dashed=False, arrow=True,
)
```

**自动走线只保证不穿过两端框，不保证避开中间其他框。** 要绕开，用 `gutter` 抬高拐点、`channel` 走外侧，或直接给 `pts`。这是它比 draw.io 弱的地方——draw.io 会自动避让。

### 3.5 六条硬规矩（都是踩过的）

1. **画布宽度是唯一杠杆。** 加 dpi、放大字号都无效：节点框跟字号同比例放大，适应页宽后又缩回去。要让字变大只有一条路——**减少宽度**（拆行、换竖排、缩 `pad`）。
2. **横排最多 3–4 个节点。** 5 个以上画布爆炸（实测 4 节点同行把画布从 900 拉到 3000）。
3. **双向箭头必须错开锚点。** 两个方向都用 `ft=0.5/tt=0.5` 会完全重合，改成 `ft=0.3` / `tt=0.7`。
4. **容器标题太长会撑宽整张图。** 标题里换行（`\n`），或把说明挪到图注。
5. **容器深度不要超过三层。** 每层 `pad` 都往两边加宽，三层以上横向就爆了。
6. **短边上不要写标签。** `label` 不给 `lx`/`ly` 时取折线中点，竖向短边（两个框上下相邻）的中点就落在两框之间的缝里，压住框线。要么去掉标签，要么写 `lx`/`ly` 指到旁边的空白处。

### 3.6 与 draw.io 的分工

| 场景 | 用哪个 |
|---|---|
| 一次性出图、坐标基本不变、要走线避让 | **draw.io** |
| 十几张同源图、反复增删节点、要逐个算印刷字号 | **gen3** |
| 只画一两张示意图 | Graphviz（见 §二） |

两者不是替代关系。**gen3 的弱项是跨容器避让**——中间隔着别的框时得手工给 `gutter` / `channel` / `pts`；draw.io 强在这一条。所以流程图、带大量交叉连线的图仍然用 Graphviz 或 draw.io，gen3 只适合**层级清晰、走线规则的正交框图**。

源文件在 `scripts/gen3/`（`gen3.py` 本体 + `example.py` 就是上面这段）。依赖 Noto Sans CJK 与 chrome-headless-shell；每次截图用独立 `--user-data-dir`，否则会拿到上一次的旧图。

## 四、draw.io


详细规范在 **`drawio-arch`** 技能里（元素分类、层级表达、字号四档、连线判据、改已有图的流程）。这里只放必须记住的三条：

1. **用 Python 直写 XML**，不要手点。`draw.io` 的 `.drawio` 就是 `mxfile/mxGraphModel/root/mxCell`，脚本生成可复现可 diff。
2. **导出必须带四个参数**，否则容器里必崩：

```bash
/home/s/Applications/drawio/squashfs-root/AppRun \
  --no-sandbox --disable-dev-shm-usage --disable-gpu \
  --user-data-dir=/tmp/dio-$$ \
  -x -f png --scale 2 -o out.png in.drawio
```

`--user-data-dir` 一定要换新的：桌面 GUI 常驻在 `~/.config/draw.io`，共用会互相覆盖。

3. **三个已踩的坑**：
   - `ElementTree` 属性值不能是 `None`（抛 `TypeError: cannot serialize None`），空值写 `""`。
   - 悬挂边（只给 `sourcePoint`/`targetPoint`）有时不渲染，改用 `source`+`target`+途经 `mxPoint`。**注意只有悬挂边是脆的**：正常的 `source`+`target` 连线（含跨容器、正交自动绕行）实测渲染正常（2026-12-03 复测），别把这一条误记成「drawio 连线不渲染」。
   - 文字块样式必须带 `whiteSpace=wrap` 才折行；边上的 label 会压在别的连线上，**把标签改成独立文本块**。

## 五、出图必看（这一步不能省）

渲染完立刻 `read_image` 看一眼，按这五项核：

1. 文字有没有溢出框、被裁掉。
2. 连线有没有穿过方框或压住文字。
3. 箭头指向是不是我以为的那个节点。
4. 同一行的节点有没有错位（`rank=same` 漏写）。
5. 图注说的和图上画的是不是一回事。

**通常要改 3 轮**：第一轮看溢出，第二轮看连线交叉，第三轮才能看顺不顺眼。改完重新渲染再看，别看旧图。

## 六、把图嵌进文档

### 6.1 Markdown

```markdown
![图 6　标题](figs/foo.png){width=96%}
*图 6：图注写这一张图说明了什么，不写"如图所示"这种空话。*
```

`{width=...}` 是 pandoc 属性，weasyprint 认。**百分比比绝对宽度稳**。

### 6.2 宽图在 A4 里看不清 → 横排整页

图宽高比大于 1.6 时，竖排 A4 里会被压到半页。做法：CSS 定义横排页，正文用 raw div 包住图与图注：

```css
@page figland { size: A4 landscape; margin: 8mm 10mm; }
.figland { page: figland; break-before: page; break-after: page; }
.figland img { max-width: 100%; max-height: 171mm; }
.figland em { display: block; font-size: 8pt; line-height: 1.45; margin-top: 3mm; }
```

```markdown
<div class="figland" markdown="1">

![图 8　标题](figs/wide.png){width=100%}

*图 8：图注与图同页。*
</div>
```

pandoc 会渲染成 `<div class="figland" data-markdown="1">`，weasyprint 认 `page:` 属性。

### 6.2b 两个必踩的坑：pandoc 的 max-width、以及「图注被塞进同一段」

**坑一：pandoc 内嵌样式把图宽锁在 432pt。** `pandoc -s` 生成的 HTML 自带一段 `<style>`，里面有

```css
body { margin: 0 auto; max-width: 36em; padding: 0 50px; }
```

打印媒体下 `font-size: 12pt`，于是 `36em = 432pt`。**无论你的 CSS 写 `width:100%` 还是 `!important` 都改不动它**——因为限的是 `body`，不是 `img`。症状很典型：`pdfimages -list` 显示图在横版页（可印 791pt）上只有 432pt，右侧一大片空白，而你单独做个 probe 页同一条 CSS 却能撑满。

解法只有一条，加在自家样式表最前面：

```css
html, body { max-width: none !important; padding-left: 0 !important; padding-right: 0 !important;
             margin-left: 0 !important; margin-right: 0 !important; }
```

实测效果：图宽 **432pt → 754pt**（1.75 倍）。如果用户说过「图不清楚」而你又量到 432pt，先查这条。

**坑二：图注与图片被 pandoc 塞进同一个 `<p>`。** 源 markdown 里 `![](x.png)` 与 `*图 N：…*` 之间**缺空行**时，pandoc 会把两者渲成 `<p><img …> <em>图 N：…</em></p>` 一段，导致：① alt 文本被渲成额外图注（重复两次）；② 图注跟着图缩在同一个块里，`page-break-after` 失效。修法两条一起上：

```markdown
::: figblock
![](figs/wide.png)

*图 8：图注与图同页。*
:::
```

- 用 **pandoc fenced div**（`::: figblock`）而不是 `<div markdown="1">`，一次包住图+图注，weasyprint 认 `.figblock { page: figpage; page-break-before: always; page-break-after: always }`。
- **多个 class 必须写成 `::: {.figblock .tallp}`**。写成 `::: figblock tallp` 会把整串当字面文本打出来（我就这么把 `::: figblock tallp` 印在 PDF 页眉上）。
- 图片用**空 alt**（`![](...)`），标题只写在图注里，否则图注会出现两遍。

**坑三：源 markdown 里带 `{width=96%}` 就删掉。** pandoc 会渲成 `style="width:96.0%"` 内联样式，压过你的 CSS；宽度交给样式表控制。

### 6.3 出 PDF 核对

```bash
bash figs/build-pdf.sh report.md out.pdf
pdftoppm -f 18 -l 18 -r 100 -png out.pdf /tmp/x   # 看第 18 页
pdfinfo out.pdf | grep Pages
```

横排页核对：`pdfinfo` 看整本页数，看图所在页的实际尺寸应是 `841.89 x 595.28 pts`。

**必须做的一条定量核对**（比肉眼看可靠）：

```bash
pdfimages -list out.pdf | awk 'NR>2 && $4>2000 { printf "页%-4s %5dx%-5d dpi=%s → 印刷宽%.0fpt\n", $1,$4,$5,$13,$4/$13*72 }'
```

印刷宽 ≈795pt（横版扣边距）或 ≈527pt（竖版扣边距）才算撑满。**只看 `-r 100` 的截图会让 432pt 和 754pt 看起来差不多**——因为截图尺寸也跟着缩放，这也是我第一次判断失误的原因。

## 七、自检清单

- [ ] 选的是对的工具（一次性 → draw.io；十几张反复重排 → gen3，见 §三）
- [ ] 三处 `fontname` 都写了，图里没有方框字符
- [ ] 一张图颜色不超过五类，且颜色跟含义走
- [ ] `rank=same` 每行单独写，同层节点没错位
- [ ] **`{rank=same}` 每行不超过 3 个节点**（四个同行能把画布拉宽 5 倍）
- [ ] 跨簇连线带 `ltail`/`lhead`，没有乱穿
- [ ] 图上每个箭头都能在原文/事实里找到出处，没有臆测的连接
- [ ] 出图后 `read_image` 至少看过一遍，改过再重看
- [ ] **算过印刷字号**（§2.5），最小字 ≥ 正文的 1.2 倍；低于就改结构，不是加 dpi
- [ ] 嵌进文档后按页号抽检过，宽图用横排页、近方图用竖版页
- [ ] **`pdfimages -list` 量过印刷宽**：横版 ≥790pt / 竖版 ≥540pt，并已排除 pandoc `body{max-width:36em}` 的 432pt 陷阱
- [ ] 图注与图片之间有空行、用 `::: figblock` 包住，图注没有重复两遍
- [ ] 图号与正文引用一致（插图后记得顺延后面的图号）

## 八、附：可复用件

- `templates/flow.dot` — 竖排主链 + 旁支注记，最快改出来的骨架
- `templates/cluster.dot` — 左右两簇（发送/接收、请求方/响应方）对照
- `scripts/render.sh` — 批量渲染目录下全部 `.dot`，回显每张图的像素尺寸；缺 `fontname` 会先告警
- `scripts/figwidth.py` — 量 PDF 里每张图的印刷宽与等效字号（§2.5/§6.3 判据的可执行版）
- `scripts/gen3/gen3.py` — 声明式树 → SVG → PNG 的生成器本体（§三）
- `scripts/gen3/example.py` — 最小可跑示例，复制改就是新图

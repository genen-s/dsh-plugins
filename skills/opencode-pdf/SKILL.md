---
name: opencode-pdf
description: 把 Markdown 转成「DSH opencode 皮肤」配色的 PDF——白底/深色两档、带目录和页码、mermaid 转矢量图、宽图自动横排 A4、表格按列数自适应，含「图看不清」的印刷字号判据与量法。凡任务要把 md/手册/报告出成 PDF，且希望配色版式跟 DSH 侧边栏（dsh-opencode-palette 插件）一致时用。
whenToUse: 需要把 Markdown 转 PDF；要「按 opencode 调色板/皮肤出 PDF」；要白底可打印版；要给长文档加目录页码；要把带 mermaid 的文档做成 PDF；用户抱怨 PDF 里的图看不清、字太小
---

# Markdown → opencode 皮肤 PDF

## 一句话

`node ~/.dsh/skills/opencode-pdf/md2pdf.mjs --input a.md --output b.pdf` —— 一条命令出带目录、页码、矢量图的 A4 PDF，配色直接取自 DSH 皮肤插件。

## 什么时候用 / 不用

- 用：技术手册、架构文档、审计报告要出 PDF；要跟侧边栏观感一致；要可打印白底版；文档里有 mermaid。
- 不用：只是想把 md 贴进邮件（直接发 md）；要 docx/pptx（走 pandoc 其他 writer）。

## 前置（缺什么补什么）

| 依赖 | 本机位置 | 缺失时 |
|---|---|---|
| pandoc | `/usr/bin/pandoc`（3.1.3+） | `apt install pandoc` |
| Chrome | `/usr/bin/google-chrome` | 用 `CHROME_BIN=/path/to/chrome` 指定 |
| playwright-core | `~/.dsh/profiles/web/node_modules/playwright-core` | `WEB_MODULES=...` 指向含它的 node_modules |
| mermaid | `~/.dsh/profiles/web/node_modules/mermaid/dist/mermaid.min.js` | 同上 |
| pdftotext/pdfinfo | poppler-utils | `apt install poppler-utils`（目录页码必需） |
| Node | **`/home/s/.local/bin/node`（v22）** | v18 会报 import attributes 错 |

30 秒自检：

    for c in pandoc google-chrome pdftotext; do command -v $c >/dev/null || echo "缺 $c"; done
    /home/s/.local/bin/node -e "require('/home/s/.dsh/profiles/web/node_modules/playwright-core')" && echo playwright-ok

## 用法

    N=/home/s/.local/bin/node
    $N ~/.dsh/skills/opencode-pdf/md2pdf.mjs \
      --input  docs/手册.md \
      --output docs/手册.pdf \
      --theme  opencode \
      --mode   light \
      --title  "手册标题"

| 参数 | 默认 | 说明 |
|---|---|---|
| `--input` | 必填 | Markdown 源（GFM 语法） |
| `--output` | 必填 | PDF 输出路径（目录不存在会自动建） |
| `--theme` | `opencode` | 皮肤 id，见下表 |
| `--mode` | `light` | `light`（白底黑字，2026-11-09 起默认）｜`dark`（深色） |
| `--title` | 输入文件名 | 页眉文字 + PDF 元数据标题 |
| `--heading` | 自动 | 标题色覆盖，如 `#1f5fbf` |

环境变量：`CHROME_BIN`、`WEB_MODULES`、`OPENCODE_PALETTE_DIR`（指向 dsh-opencode-palette 包）。

## 可用皮肤

37 款，id 即插件里的键：`opencode` `tokyonight` `dracula` `gruvbox` `matrix` `rosepine` `catppuccin` `catppuccin-frappe` `catppuccin-macchiato` `solarized` `synthwave84` `everforest` `nord` `kanagawa` `nightowl` `one-dark` `monokai` `palenight` `material` `ayu` `carbonfox` `cobalt2` `cursor` `aura` `flexoki` `github` `zenburn` `mercury` `osaka-jade` `vesper` `vercel` `lucent-orng` `orng` `amoled` `oc-2` `onedarkpro` `shadesofpurple`。

查全部（含明暗两档 token）：

    node -e "const p=require('/home/s/.dsh/skills/opencode-pdf/palettes.json');console.log([...new Set(Object.keys(p).map(k=>k.split('|')[0]))].join(' '))"

## 输出长什么样

- A4 竖版，页边距 17/15/15/15 mm，页眉＝标题、页脚＝「当前页 / 总页数」
- **目录**：自动收 h2 + h3，二级条目标蓝、三级缩进；页码两遍渲染回填；条目可点击跳转
- **图表**：mermaid 在浏览器里渲染成内联 SVG（矢量，可缩放可搜索）；宽高比 > 1.25 的图自动独占 A4 **横版页**
- **表格**：去掉 pandoc 生成的 colgroup 按内容排版；≥5 列 7.9pt、≥6 列 7.4pt，行不跨页
- **代码块**：等宽字体、浅色/深色面板、自动换行（不裁切长行）
- 配色全部来自皮肤 token：正文黑/白、标题色、链接色、行内码色、边框色，一处改皮肤全书跟着变

## 工作原理（出问题先看这五步）

1. **取色板**：优先读 `~/.dsh/profiles/web/node_modules/dsh-opencode-palette/lib/client.js`，按 `const <theme> = {...}` 解析并在 `defs` 里解别名；插件不在就用同目录 `palettes.json`（37×2 档内置副本）。
2. **拆 mermaid**：正则抠出 ```` ```mermaid ```` 块换成占位 `<div class="mmd" data-i="N">`。
3. **正文**：`pandoc -f gfm -t html5 --no-highlight --wrap=none`，随后剥 colgroup、扫描 h2/h3 生成目录骨架（页码先写 `000`）。
4. **浏览器**：playwright 启 Chrome → setContent → 注入 mermaid.min.js → 逐张 `mermaid.render()` 塞回 SVG → 按宽高比打 `wide` 标记 → 统计目录占几页。
5. **两遍打印**：先出临时 PDF → `pdftotext` 按 `\f` 切页、去页眉页码、按「24/16/12/8 字符」逐级 needle 定位每个标题首次出现页 → 回填目录 → 再打印正式件。

## 坑（都是踩过的）

1. **中文在 Chrome PDF 里是 Type 3 字体**：文件本身是矢量（`pdfimages -list` 为空可证），但少数阅读器/预览面板会按页光栅化，看着像截图、放大发虚——那不是图片，换阅读器即可。
2. **mermaid 不能交给 pandoc**：必须浏览器渲染；`--self-contained` 只会得到一段代码块。
3. **pandoc GFM 会按横线长度写列宽**：不剥 `colgroup` 的话长文本列被压成一条缝。
4. **标题含行内 code 会被 pdftotext 拆成多段**（`2.3b` / `path_index` / 中文分段），且页眉会插进中间——所以定位前要删页眉与页码，并用多级 needle 逐级放宽。
5. **目录行宽必须固定**：页码位 `flex: 0 0 8mm` + `tabular-nums`，否则回填数字后行高变化、分页漂移，页码全错。
6. **横版页靠 CSS 命名页**：`@page wide { size: A4 landscape }` + `.mmd.wide { page: wide }`，必须 `preferCSSPageSize: true` 才生效。
7. **Node 版本**：必须 v22（`/home/s/.local/bin/node`），v18 直接 import attributes 报错。
8. **深色版打印费墨**：默认即 light（白底黑字，正文 `#1a1a1a`）；要深色版显式传 `--mode dark`。白底版默认标题深蓝 `#1f5fbf`（对比度 6.2:1），要换色用 `--heading`。

9. **进程偶发挂住不退出**（2026-10-27 修）：PDF 已落盘但浏览器/连接不释放，命令卡十几分钟。已在 `md2pdf.mjs` 加看门狗：`PDF_WATCHDOG_MS`（默认 120000）超时强制退出码 3；正常结束时清定时器、`browser.close()` 只发不等、300ms 后显式 `process.exit(0)`。另：**md 里的图片不要用相对路径**——`setContent` 下相对路径加载失败，会渲成 14×16 破图；临时把 `![](x.png)` 换成 base64 data URI 即可。

10. **图看不清 ≠ 分辨率不够**（2026-11-30，用户报「图都太不清楚」查出来的）。真正的判据是**印刷字号**，只取决于画布宽高比与页方向，跟导出多少像素无关：
    ```
    实际印刷字号(pt) = 最小 fontsize × 页面可印宽度 / 图物理宽度
    ```
    三种错误判断都被实测推翻：① 加 dpi 无效——2444px 宽的图放 180mm 页上，`fontsize=9` 只剩 **2.5pt**（正文 9.5pt）；② 把 fontsize 调大 3 倍无效——dot 的节点框与画布同比例放大，`图宽÷字号` 从 200 变 200；③ 只换横版页也不够——图本身极扁时（如 11000×937）横版只剩 4pt。
    **真正有效的三步**（按性价比）：① 砍 `{rank=same; A;B;C;D;}` 的强制同行（它是把画布拉宽 5–10 倍的元凶；拆两行实测 6.7pt→11.3pt，两行三列改单列竖排 6.9pt→12.6pt）；② 换页方向（宽高比 >1.4 用横版，0.8–1.3 的近方图反而要用竖版，因为横版高度只剩 494pt）；③ 缩短 cluster label。目标：图里最小印刷字 ≥ 正文的 1.2 倍。
    **量法**（别靠截图看，截图跟着缩放看不出差别）：`pdfimages -list out.pdf` 读 `x-ppi`，`印刷宽 = 像素宽 / x-ppi × 72`。或用 `diagram` 技能的 `scripts/figwidth.py out.pdf` 直接列出每张图的印刷宽与判定。
    **低层 id 里的陷阱**（用 weasyprint 手工管线时才遇到）：pandoc `-s` 内嵌的 `body { max-width: 36em }` 在打印 `12pt` 下等于 **432pt**，会死锁图宽，`img { width:100% !important }` 都压不过它（限的是 body 不是 img）——必须在自家样式表加 `html, body { max-width: none !important; padding: 0 !important }`。实测这一步让图宽从 432pt 变 **754pt**（1.75 倍）。

## 验收（三条，1 分钟内跑完）

    pdfinfo  out.pdf | grep -E '^Pages|Page size'        # 页数、A4
    pdfimages -list out.pdf | wc -l                      # 应为 2（仅表头两行）= 没有位图
    pdftotext -layout -f 2 -l 3 out.pdf - | grep -c '—'  # 目录缺页码条数，应为 0

**有插图时追加一条**（这条不能省，肉眼看截图判断不出来）：

    pdfimages -list out.pdf | awk 'NR>2 && $4>2000 {printf "页%s %dx%d → 印刷宽%.0fpt\n",$1,$4,$5,$4/$13*72}'

横版图页 ≥790pt、竖版 ≥540pt 才算撑满；只到 432pt 就是撞了上面第 10 条的 `max-width` 陷阱。
或直接跑 `python3 ~/.dsh/skills/diagram/scripts/figwidth.py out.pdf`，它会逐张给印刷宽与「撑满/偏窄/明显偏窄」判定。

再加一眼：`pdftoppm -f 1 -l 1 -r 90 -png out.pdf /tmp/p` 看首页配色对不对。

## 已知局限

- 目录只收 h2/h3（h4 不进目录，避免长文目录失控）。
- 页面顺序只能是「竖版正文 + 横版整页插图」，做不了同页混排。
- PDF 书签（outline）自动生成（2026-11-09 起）：`page.pdf()` 传 `outline: true`（playwright≥1.42），Chrome 按 h1–h6 排页码。历史旧 PDF 可用本目录 `add_outline.py` 后处理补书签。
- 极端密集的整机数据流图即使横版也偏小：矢量放大清晰，但打印出来费眼；需要时单独出 A3 版本（改 `@page wide` 的 size）。

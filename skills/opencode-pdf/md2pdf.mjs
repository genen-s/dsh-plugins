#!/usr/bin/env node
// md2pdf.mjs — Markdown → PDF，按 DSH 插件 dsh-opencode-palette 的皮肤配色渲染。
//
// 用法：
//   NODE_PATH=... node tools/pdf/md2pdf.mjs \
//     --input docs/E318_架构参考手册_20261022.md \
//     --output docs/E318_架构参考手册_20261022.pdf \
//     [--theme opencode] [--title "E318 架构参考手册"]
//
// 依赖（本机已装）：pandoc 3.x、playwright-core + /usr/bin/google-chrome、
//   ~/.dsh/profiles/web/node_modules/mermaid/dist/mermaid.min.js
// 皮肤色板直接从插件源码 lib/client.js 里解析（const <theme> = {...}），不手抄颜色。

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const WEB_MODULES = process.env.DSH_WEB_MODULES || '/home/s/.dsh/profiles/web/node_modules';
const PLUGIN_DIR = process.env.OPENCODE_PALETTE_DIR || path.join(WEB_MODULES, 'dsh-opencode-palette');
const MERMAID_JS = path.join(WEB_MODULES, 'mermaid/dist/mermaid.min.js');
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';

function opt(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const INPUT = opt('input');
// —— 看门狗：浏览器偶发不退出，超时强制结束进程（默认 120s，PDF_WATCHDOG_MS 可覆盖）——
const WATCHDOG_MS = Number(process.env.PDF_WATCHDOG_MS || 120000);
const watchdog = setTimeout(() => {
  console.error(`[md2pdf] 看门狗触发：${WATCHDOG_MS}ms 未收尾，强制退出（PDF 若已落盘即可用）`);
  process.exit(3);
}, WATCHDOG_MS);

const OUTPUT = opt('output');
const THEME = opt('theme', 'opencode');
const MODE = opt('mode', 'light'); // dark | light（2026-11-09 用户指定默认白底黑字）
const TITLE = opt('title', path.basename(INPUT || 'document', '.md'));
if (!INPUT || !OUTPUT) {
  console.error('用法: node md2pdf.mjs --input <a.md> --output <b.pdf> [--theme opencode] [--title T]');
  process.exit(2);
}

// ---------- 1. 从插件源码解析皮肤色板 ----------
function objectAt(src, name) {
  const anchor = `const ${name} = {`;
  const i = src.indexOf(anchor);
  if (i < 0) return null;
  let depth = 0;
  let j = i + anchor.length - 1; // 指向 '{'
  const start = j;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) { j++; break; } }
  }
  return Function('return (' + src.slice(start, j) + ')')();
}

function loadPalette(themeId) {
  // 首选：直接读 DSH 插件源码（皮肤会随插件升级，永远是最新）
  try {
    const src = fs.readFileSync(path.join(PLUGIN_DIR, 'lib/client.js'), 'utf8');
    const ident = themeId.replace(/-/g, '_');
    const t = objectAt(src, ident) || objectAt(src, themeId);
    if (t && t.theme) {
      const defs = t.defs || {};
      const out = {};
      for (const [k, v] of Object.entries(t.theme)) {
        const raw = v && typeof v === 'object' ? (MODE === 'light' ? (v.light ?? v.dark) : (v.dark ?? v.light)) : v;
        out[k] = defs[raw] || raw;
      }
      return out;
    }
  } catch { /* 插件不在，走内置副本 */ }
  // 兜底：随技能分发的 palettes.json（37 款皮肤 × 明暗两档）
  const bundled = JSON.parse(fs.readFileSync(path.join(__dirname, 'palettes.json'), 'utf8'));
  const hit = bundled[`${themeId}|${MODE}`] || bundled[`${themeId}|dark`];
  if (!hit) throw new Error(`皮肤 ${themeId} 既不在插件也不在内置色板表里；可用：${Object.keys(bundled).filter(k=>k.endsWith('|'+MODE)).map(k=>k.split('|')[0]).join(', ')}`);
  return hit;
}

const P = loadPalette(THEME);
// 标题色：白底版默认深蓝（对比度 6.2:1），深色版沿用皮肤 heading token，可用 --heading 覆盖
const HEADING = opt('heading', MODE === 'light' ? '#1f5fbf' : (P.markdownHeading || P.primary));

// ---------- 2. 抽出 mermaid 代码块，其余交给 pandoc ----------
const md = fs.readFileSync(INPUT, 'utf8');
const diagrams = [];
const prepared = md.replace(/```mermaid[ \t]*\r?\n([\s\S]*?)```/g, (_m, code) => {
  const idx = diagrams.length;
  diagrams.push(code.trim());
  return `\n<div class="mmd" data-i="${idx}"></div>\n`;
});

let bodyHtml = execFileSync('pandoc', ['-f', 'gfm', '-t', 'html5', '--no-highlight', '--wrap=none'], {
  input: prepared,
  maxBuffer: 64 * 1024 * 1024,
}).toString('utf8');
// GFM 管道表按分隔线长度推算列宽，常把长文本列压扁：去掉 colgroup 让浏览器按内容排版
bodyHtml = bodyHtml.replace(/<colgroup>[\s\S]*?<\/colgroup>/g, '');

// ---------- 2.5 目录（h2/h3，页码两遍渲染后回填） ----------
const tocEntries = [];
bodyHtml = bodyHtml.replace(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g, (m, lvl, attrs, inner) => {
  const idm = /id="([^"]+)"/.exec(attrs);
  const id = idm ? idm[1] : `sec-${tocEntries.length}`;
  const text = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  if (text) tocEntries.push({ id, text, level: Number(lvl) });
  return idm ? m : `<h${lvl}${attrs} id="${id}">${inner}</h${lvl}>`;
});

const tocHtml = `<nav class="toc"><div class="toc-title">目录</div><ul>${
  tocEntries.map((e, i) =>
    `<li class="l${e.level}"><a href="#${e.id}">${e.text}</a><span class="dots"></span><span class="pg" data-i="${i}">000</span></li>`
  ).join('')
}</ul></nav>`;

// ---------- 2.6 图表交叉引用自动链接（"图 N / 表 N" → 对应标题锚点） ----------
{
  const figMap = new Map(); // '图12' / '表3-2' -> 标题 id
  bodyHtml.replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/g, (m, lvl, attrs, inner) => {
    const idm = /id="([^"]+)"/.exec(attrs);
    if (!idm) return m;
    const text = inner.replace(/<[^>]+>/g, '').trim();
    const fm = /^(图|表)\s*(\d+(?:[-.]\d+)?)/.exec(text);
    if (fm) figMap.set(fm[1] + fm[2], idm[1]);
    return m;
  });
  if (figMap.size) {
    const parts = bodyHtml.split(/(<[^>]+>)/);
    let skip = 0; // >0：在 a/h/pre/code/style/script 内，不转（防嵌套 a、防代码块误伤）
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i];
      if (s.startsWith('<')) {
        if (/^<(a[\s>]|h[1-6][\s>]|pre[\s>]|code[\s>]|style[\s>]|script[\s>])/i.test(s)) skip++;
        else if (/^<\//.test(s)) skip = Math.max(0, skip - 1);
        continue;
      }
      if (skip) continue;
      parts[i] = s.replace(/(图|表)\s*(\d+(?:[-.]\d+)?)/g, (w, k, n) => {
        const id = figMap.get(k + n);
        return id ? `<a class="xref" href="#${id}">${w}</a>` : w;
      });
    }
    bodyHtml = parts.join('');
  }
}

const firstH2 = bodyHtml.search(/<h2/);
bodyHtml = firstH2 > 0 ? bodyHtml.slice(0, firstH2) + tocHtml + bodyHtml.slice(firstH2) : tocHtml + bodyHtml;

// ---------- 3. 组装 HTML（配色全部来自皮肤 token） ----------
const css = `
:root {
  --bg: ${P.background};
  --panel: ${P.backgroundPanel};
  --elem: ${P.backgroundElement};
  --text: ${P.markdownText || P.text};
  --muted: ${P.textMuted};
  --border: ${P.border};
  --border-subtle: ${P.borderSubtle || P.border};
  --heading: ${HEADING};
  --link: ${P.markdownLink};
  --link-text: ${P.markdownLinkText};
  --code: ${P.markdownCode};
  --code-block: ${P.markdownCodeBlock};
  --quote: ${P.markdownBlockQuote};
  --strong: ${P.markdownStrong};
  --emphasis: ${P.markdownEmph};
  --li: ${P.markdownListItem};
  --ok: ${P.success}; --warn: ${P.warning}; --err: ${P.error};
}
@page { size: A4; margin: 17mm 15mm 15mm; }
@page wide { size: A4 landscape; margin: 12mm 14mm; }
html { background: var(--bg); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font-family: "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "AR PL UKai CN", sans-serif;
  font-size: 10.2pt; line-height: 1.72; -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4, h5, h6 { color: var(--heading); font-weight: 600; line-height: 1.35; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 20pt; margin: 0 0 6mm; padding-bottom: 3mm; border-bottom: 1px solid var(--border); }
h2 { font-size: 14pt; margin: 9mm 0 3mm; padding-bottom: 2mm; border-bottom: 1px solid var(--border-subtle); }
h3 { font-size: 11.6pt; margin: 6mm 0 2mm; }
h4 { font-size: 10.6pt; margin: 4mm 0 1.5mm; color: var(--strong); }
p { margin: 0 0 2.4mm; }
a { color: var(--link); text-decoration: none; }
a.xref { color: var(--link); }
strong { color: var(--strong); font-weight: 600; }
em { color: var(--emphasis); }
ul, ol { margin: 0 0 2.6mm; padding-left: 6.5mm; }
li { margin: 0.6mm 0; }
li::marker { color: var(--li); }
code, kbd, samp {
  font-family: "JetBrains Mono", "DejaVu Sans Mono", "Liberation Mono", monospace;
  font-size: 8.9pt; background: var(--elem); color: var(--code);
  padding: 0.3mm 1.2mm; border-radius: 1.2mm; word-break: break-word;
}
pre {
  background: var(--panel); border: 1px solid var(--border-subtle); border-radius: 2mm;
  padding: 2.6mm 3.2mm; margin: 0 0 3mm; overflow-wrap: anywhere; white-space: pre-wrap;
  break-inside: avoid; page-break-inside: avoid;
}
pre code { background: none; color: var(--code-block); padding: 0; font-size: 8.4pt; line-height: 1.5; }
blockquote {
  margin: 0 0 3mm; padding: 2.2mm 3.4mm; background: var(--panel);
  border-left: 2.4mm solid var(--quote); border-radius: 0 1.6mm 1.6mm 0; color: var(--muted);
}
blockquote p:last-child { margin-bottom: 0; }
table { border-collapse: collapse; width: 100%; margin: 0 0 3.6mm; font-size: 8.5pt; line-height: 1.45; }
th { background: var(--elem); color: var(--text); font-weight: 600; text-align: left; padding: 1.4mm 2mm; border: 1px solid var(--border); }
td { padding: 1.2mm 2mm; border: 1px solid var(--border-subtle); vertical-align: top; }
tr { break-inside: avoid; page-break-inside: avoid; }
table code { font-size: 8pt; }
hr { border: none; border-top: 1px solid var(--border); margin: 5mm 0; }
img { max-width: 100%; }
.toc { break-before: page; break-after: page; }
.toc-title { color: var(--heading); font-size: 17pt; font-weight: 600; margin: 0 0 1mm; }
.toc-sub { color: var(--muted); font-size: 8.6pt; margin: 0 0 4mm; padding-bottom: 2mm; border-bottom: 1px solid var(--border-subtle); }
.toc ul { list-style: none; margin: 0; padding: 0; }
.toc li { display: flex; align-items: baseline; font-size: 9.1pt; line-height: 1.62; }
.toc li a { color: var(--text); text-decoration: none; }
.toc li .dots { flex: 1 1 auto; border-bottom: 1px dotted var(--border-subtle); margin: 0 2mm 1.1mm; min-width: 6mm; }
.toc li .pg { flex: 0 0 8mm; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
.toc li.l2 { font-weight: 600; margin-top: 1.2mm; }
.toc li.l2 a { color: var(--heading); }
.toc li.l3 { padding-left: 7mm; }
.mmd.wide { page: wide; break-before: page; break-after: page; margin: 0; }
.mmd.wide svg { max-width: 100%; max-height: 165mm; }
table.t5 { font-size: 7.9pt; }
table.t6 { font-size: 7.4pt; }
table.t6 code, table.t5 code { font-size: 7.2pt; }
.mmd { break-inside: avoid; page-break-inside: avoid; margin: 3mm 0 4.5mm; text-align: center; }
.mmd svg { max-width: 100%; height: auto; }
.mmd .mmd-err { color: var(--err); font-size: 8.5pt; text-align: left; }
`;

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${TITLE.replace(/[<>&]/g, '')}</title><style>${css}</style></head><body>${bodyHtml}</body></html>`;

// ---------- 4. 渲染 mermaid + 出 PDF ----------
const { chromium } = require(path.join(WEB_MODULES, 'playwright-core'));

const mermaidVars = {
  background: P.background,
  primaryColor: P.backgroundElement,
  primaryTextColor: P.text,
  primaryBorderColor: P.border,
  secondaryColor: P.backgroundPanel,
  tertiaryColor: P.backgroundPanel,
  lineColor: MODE === 'light' ? (P.textMuted || P.border) : P.border,
  textColor: P.text,
  mainBkg: P.backgroundElement,
  nodeBorder: P.border,
  clusterBkg: P.backgroundPanel,
  clusterBorder: MODE === 'light' ? P.border : P.borderSubtle,
  titleColor: HEADING,
  edgeLabelBackground: P.background,
  fontFamily: '"Noto Sans CJK SC", "Source Han Sans SC", sans-serif',
  fontSize: '13px',
};

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
});
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
if (diagrams.length) {
  await page.addScriptTag({ content: fs.readFileSync(MERMAID_JS, 'utf8') });
  const result = await page.evaluate(async ({ sources, vars }) => {
    window.mermaid.initialize({
      startOnLoad: false, theme: 'base', themeVariables: vars,
      securityLevel: 'loose', fontFamily: vars.fontFamily,
    });
    let ok = 0; const errors = [];
    for (let i = 0; i < sources.length; i++) {
      try {
        const { svg } = await window.mermaid.render('mmd_svg_' + i, sources[i]);
        const host = document.querySelector(`.mmd[data-i="${i}"]`);
        if (host) { host.innerHTML = svg; ok++; }
      } catch (e) { errors.push(`#${i}: ${e && e.message ? e.message : e}`); }
    }
    // 宽高比 > 1.25 的图放横版页（可用宽度 180mm → 269mm）
    let wide = 0;
    document.querySelectorAll('.mmd').forEach((host) => {
      const svg = host.querySelector('svg');
      if (!svg) return;
      const box = svg.getBoundingClientRect();
      if (box.height > 0 && box.width / box.height > 1.25) { host.classList.add('wide'); wide++; }
    });
    // 列数 ≥5 的表缩小字号
    document.querySelectorAll('table').forEach((t) => {
      const th = t.tHead ? t.tHead.rows[0] : t.rows[0];
      const n = th ? th.cells.length : 0;
      if (n >= 6) t.classList.add('t6'); else if (n >= 5) t.classList.add('t5');
    });
    return { ok, errors, wide };
  }, { sources: diagrams, vars: mermaidVars });
  console.log(`mermaid: ${result.ok}/${diagrams.length} 张渲染成功（宽图转横版 ${result.wide} 张）`);
  for (const e of result.errors) console.log('  ⚠ ' + e.replace(/\n/g, ' ').slice(0, 160));
  await page.waitForTimeout(400);
}

await page.emulateMedia({ media: 'print' });
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });

// 量目录占几页（.toc 独占起始页，高度 / 正文可用高度取整）
const tocPages = await page.evaluate(() => {
  const toc = document.querySelector('.toc');
  if (!toc) return 0;
  const mm = 96 / 25.4;
  const contentH = (297 - 17 - 15) * mm; // A4 高 - 上下页边距
  return Math.max(1, Math.ceil(toc.getBoundingClientRect().height / contentH));
});

const TMP = OUTPUT.replace(/\.pdf$/i, '.__toc.pdf');
const PRINT_OPTS = {
  outline: true, tagged: true, // Chrome 按 h1–h6 自动生成 PDF 书签；outline 必须搭配 tagged 才生效（实测）
  printBackground: true,
  preferCSSPageSize: true,
  displayHeaderFooter: true,
  headerTemplate: `<div style="width:100%;font-size:7px;color:${P.textMuted};padding:0 15mm;text-align:-webkit-right;">${TITLE}</div>`,
  footerTemplate: `<div style="width:100%;font-size:8px;color:${P.textMuted};text-align:center;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
};

// 第一遍：出临时 PDF，用来量每个标题落在第几页
await page.pdf({ ...PRINT_OPTS, path: TMP });

if (tocEntries.length) {
  const raw = execFileSync('pdftotext', [TMP, '-'], { maxBuffer: 128 * 1024 * 1024 }).toString('utf8');
  // 去掉页眉（标题）与页脚页码再比对：标题常被拆成多个内联片段，页眉会插进标题中间
  const normTitle = TITLE.replace(/\s+/g, '');
  const pagesText = raw.split('\f').map((t) =>
    t.replace(/\s+/g, '').split(normTitle).join('').replace(/\d+\/\d+/g, ''));
  const start = 1 + tocPages; // 跳过标题页 + 目录页（0 基）
  let cursor = start;
  const nums = [];
  for (const e of tocEntries) {
    const full = e.text.replace(/\s+/g, '');
    const needles = [24, 16, 12, 8].map((n) => full.slice(0, n)).filter((v, i, a) => v && a.indexOf(v) === i);
    let found = -1;
    for (const needle of needles) {
      for (let i = cursor; i < pagesText.length; i++) {
        if (pagesText[i].includes(needle)) { found = i; break; }
      }
      if (found >= 0) break;
    }
    if (found >= 0) cursor = found;
    nums.push(found >= 0 ? String(found + 1) : '—');
  }
  const miss = nums.filter((n) => n === '—').length;
  await page.evaluate((n) => {
    document.querySelectorAll('.toc .pg').forEach((el, i) => { if (n[i]) el.textContent = n[i]; });
  }, nums);
  console.log(`目录: ${tocEntries.length} 条 / 占 ${tocPages} 页 / 未定位 ${miss} 条`);
  try { fs.unlinkSync(TMP); } catch { /* ignore */ }
}

// 第二遍：页码回填后出正式件（目录行宽固定，分页不变）
await page.pdf({ ...PRINT_OPTS, path: OUTPUT });

const st = fs.statSync(OUTPUT);
console.log(`PDF: ${OUTPUT}  ${(st.size / 1024 / 1024).toFixed(2)} MB  皮肤=${THEME}/${MODE}  mermaid=${diagrams.length} 张`);
clearTimeout(watchdog);
// 显式退出：browser.close() 偶发挂住，PDF 已落盘就不再等
try { const p = browser && browser.close && browser.close(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ }
setTimeout(() => process.exit(0), 300);

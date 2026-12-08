
# -*- coding: utf-8 -*-
"""模块级架构图生成器 gen3：声明式树 → 原生 SVG（自算布局与走线）→ Chrome 栅格化为 PNG

用法见 SKILL.md §三，最小示例见同目录 example.py。
依赖：Pillow（量真字宽）、Noto Sans CJK 字体、google-chrome（截图为 PNG）。
"""
import os, sys, subprocess, math
from PIL import ImageFont

FONT = "Noto Sans CJK SC"
FONT_PATH = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
FONT_BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
_fc = {}
def _font(fs, bold=False):
    k = (fs, bold)
    if k not in _fc:
        p = FONT_BOLD if bold else FONT_PATH
        try:
            _fc[k] = ImageFont.truetype(p, fs)
        except Exception:
            _fc[k] = ImageFont.truetype(FONT_PATH, fs)
    return _fc[k]

def tw(t, fs, bold=False):
    f = _font(fs, bold)
    try:
        return f.getlength(t)
    except Exception:
        return sum(fs if ord(c) > 0x2E80 else fs*0.55 for c in t)

def wrap(text, maxw, fs, bold=False):
    out = []
    for para in text.split("\n"):
        cur = ""
        for ch in para:
            if cur and tw(cur+ch, fs, bold) > maxw:
                out.append(cur); cur = ch
            else:
                cur += ch
        out.append(cur)
    return out

KIND = {
    "fix":   ("#eef4fb", "#4a7fb5", "#16324f"),
    "prog":  ("#eaf7ee", "#4a9d6a", "#17402b"),
    "store": ("#fdf6e3", "#b8952e", "#4d3a0a"),
    "judge": ("#fdeee6", "#b8622a", "#5e2708"),
    "ext":   ("#f2f0f8", "#7a6ea8", "#2b2249"),
    "warn":  ("#fff5f5", "#c00000", "#6e0000"),
    "hub":   ("#e8eef6", "#2f5d8a", "#12263a"),
    "none":  ("#ffffff", "#8a8a8a", "#222222"),
}

class B:
    def __init__(self, key, label="", kind="fix", w=None, h=None, fs=15, children=None,
                 dir="v", gap=8, pad=10, title=None, bold=False, fill=None, stroke=None,
                 dashed=False, align="center", lw=1.2, rx=6, tfs=None, minw=0, minh=0, frame=True, valign="center"):
        self.key=key; self.label=label; self.kind=kind; self.fs=fs; self.tfs=tfs or max(12, fs)
        self.children=children or []; self.dir=dir; self.gap=gap; self.pad=pad
        self.title=title; self.bold=bold; self.w=w; self.h=h
        self.fill_=fill; self.stroke_=stroke; self.dashed=dashed; self.align=align
        self.lw=lw; self.rx=rx; self.minw=minw; self.minh=minh; self.frame=frame; self.valign=valign
        self.x=self.y=0; self._lines=[]; self.auto=True

    def measure(self):
        for c in self.children: c.measure()
        if self.children:
            th = (self.tfs+10) if self.title else 0
            if self.dir == "v":
                cwid = max(c.w for c in self.children)
                chgt = sum(c.h for c in self.children) + self.gap*(len(self.children)-1)
            else:
                cwid = sum(c.w for c in self.children) + self.gap*(len(self.children)-1)
                chgt = max(c.h for c in self.children)
            aw = max(cwid + 2*self.pad, (tw(self.title,self.tfs)+2*self.pad) if self.title else 0, self.minw)
            ah = chgt + 2*self.pad + th
            if self.w is None: self.w = aw
            else: self.w = max(self.w, aw)
            if self.h is None: self.h = max(ah, self.minh)
            else: self.h = max(self.h, ah)
        else:
            if self.w is None:
                wmax = max((tw(l, self.fs, self.bold) for l in self.label.split("\n")), default=0)
                self.w = max(wmax + 26, 80, self.minw)
            self._lines = wrap(self.label, self.w - 18, self.fs, self.bold)
            need = len(self._lines)*(self.fs+6) + 14
            self.h = max(need, self.h or 0, self.minh)
        return self

    def place(self, x, y):
        self.x, self.y = x, y
        if not self.children: return
        th = (self.tfs+10) if self.title else 0
        if self.dir == "v":
            cy = y + self.pad + th
            for c in self.children:
                c.place(x + (self.w - c.w)//2, cy); cy += c.h + self.gap
        else:
            cx = x + self.pad
            mh = max(c.h for c in self.children)
            for c in self.children:
                off = 0 if self.valign == "top" else (mh - c.h)//2
                c.place(cx, y + self.pad + th + off); cx += c.w + self.gap

    def anchor(self, side, t=0.5):
        if side == "t": return (self.x + self.w*t, self.y)
        if side == "b": return (self.x + self.w*t, self.y + self.h)
        if side == "l": return (self.x, self.y + self.h*t)
        return (self.x + self.w, self.y + self.h*t)

def allnodes(n):
    yield n
    for c in n.children: yield from allnodes(c)

def esc(s):
    return (s.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;"))

def node_svg(n, out):
    f, s, tc = KIND[n.kind]
    f = n.fill_ or f; s = n.stroke_ or s
    dash = ' stroke-dasharray="5 4"' if n.dashed else ""
    rx = n.rx
    if n.frame:
        out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="%d" ry="%d" fill="%s" stroke="%s" stroke-width="%.1f"%s/>'
                   % (n.x, n.y, n.w, n.h, rx, rx, f, s, n.lw, dash))
    if n.children or n.title:
        if n.title:
            out.append('<text x="%.1f" y="%.1f" font-family="%s" font-size="%d" font-weight="bold" fill="%s">%s</text>'
                       % (n.x+9, n.y+5+n.tfs, FONT, n.tfs, tc, esc(n.title)))
        return
    lines = n._lines
    n_lines = len(lines)
    lh = n.fs + 6
    total = n_lines*lh
    y0 = n.y + (n.h - total)/2 + n.fs*0.98
    for i, ln in enumerate(lines):
        y = y0 + i*lh
        if n.align == "left":
            out.append('<text x="%.1f" y="%.1f" font-family="%s" font-size="%d" fill="%s">%s</text>'
                       % (n.x+9, y, FONT, n.fs, tc, esc(ln)))
        else:
            out.append('<text x="%.1f" y="%.1f" text-anchor="middle" font-family="%s" font-size="%d" fill="%s">%s</text>'
                       % (n.x+n.w/2, y, FONT, n.fs, tc, esc(ln)))

def edge_path(p, q, so, si, stub=12):
    """p=exit point, q=entry point, so/si = 't'|'b'|'l'|'r'"""
    dvec = {"t":(0,-1),"b":(0,1),"l":(-1,0),"r":(1,0)}
    dv = dvec[so]; sv = dvec[si]
    s = (p[0]+dv[0]*stub, p[1]+dv[1]*stub)
    e = (q[0]+sv[0]*stub, q[1]+sv[1]*stub)
    pts = [p, s]
    vert = so in "tb"
    vert2 = si in "tb"
    if vert and vert2:
        if abs(s[0]-e[0]) < 0.6:
            pts.append(e)
        else:
            mid = (s[1]+e[1])/2
            pts += [(s[0],mid),(e[0],mid),e]
    elif vert and not vert2:
        pts += [(s[0], e[1]), e]
    elif (not vert) and vert2:
        pts += [(e[0], s[1]), e]
    else:
        if abs(s[1]-e[1]) < 0.6:
            pts.append(e)
        else:
            mid = (s[0]+e[0])/2
            pts += [(mid,s[1]),(mid,e[1]),e]
    pts.append(q)
    return pts

def poly_svg(pts, color, w, dashed, arrow, out):
    dash = ' stroke-dasharray="6 4"' if dashed else ""
    d = "M %.1f %.1f" % pts[0] + "".join(" L %.1f %.1f" % p for p in pts[1:])
    out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%.1f"%s stroke-linejoin="round"/>' % (d, color, w, dash))
    if arrow:
        a, b = pts[-2], pts[-1]
        ang = math.atan2(b[1]-a[1], b[0]-a[0])
        L, Wd = 11, 4.4
        p1 = (b[0]-L*math.cos(ang)+Wd*math.sin(ang), b[1]-L*math.sin(ang)-Wd*math.cos(ang))
        p2 = (b[0]-L*math.cos(ang)-Wd*math.sin(ang), b[1]-L*math.sin(ang)+Wd*math.cos(ang))
        out.append('<polygon points="%.1f,%.1f %.1f,%.1f %.1f,%.1f" fill="%s" stroke="%s" stroke-width="0.5"/>'
                   % (b[0],b[1],p1[0],p1[1],p2[0],p2[1],color,color))

def label_svg(x, y, text, fs, color, out, bg="#ffffff"):
    w = tw(text, fs) + 8
    if w > 190: print("  WARN label too wide: %s (%.0f)" % (text, w))
    h = fs + 6
    out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s" opacity="0.92"/>' % (x-w/2, y-h/2-1, w, h, bg))
    out.append('<text x="%.1f" y="%.1f" text-anchor="middle" font-family="%s" font-size="%d" fill="%s">%s</text>'
               % (x, y+fs*0.36, FONT, fs, color, esc(text)))

def render(root, edges, out_svg, pad=26, bg="#ffffff", padl=None, padr=None):
    pl = pad if padl is None else padl
    pr = pad if padr is None else padr
    root.measure(); root.place(pl, pad)
    W, H = root.w + pl + pr, root.h + 2*pad
    out = []
    out.append('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">' % (W, H, W, H))
    out.append('<rect x="0" y="0" width="%d" height="%d" fill="%s"/>' % (W, H, bg))
    nodes = {}
    # 先画所有框
    for n in allnodes(root):
        nodes[n.key] = n
        node_svg(n, out)
    # 再画边（在框之上）
    for e in edges:
        f, t = nodes[e["f"]], nodes[e["t"]]
        so = e.get("so","b"); si = e.get("si","t")
        p = f.anchor(so, e.get("ft",0.5)); q = t.anchor(si, e.get("tt",0.5))
        ch = e.get("channel"); gx = e.get("gutter")
        if ch:
            off = e.get("choff", 30)
            cx = (root.x - off) if ch=="left" else (root.x + root.w + off)
            pts = [p, (cx, p[1]), (cx, q[1]), q]
        elif gx:
            pts = [p, (gx, p[1]), (gx, q[1]), q]
        else:
            pts = e.get("pts") or edge_path(p, q, so, si, e.get("stub",12))
        poly_svg(pts, e.get("color","#5a6b7c"), e.get("sw",1.4), e.get("dashed",False), e.get("arrow",True), out)
        if e.get("label"):
            mid = (e.get("lx"), e.get("ly"))
            if mid[0] is None:
                k = len(pts)//2
                mid = ((pts[k-1][0]+pts[k][0])/2, (pts[k-1][1]+pts[k][1])/2)
            label_svg(mid[0], mid[1], e["label"], e.get("fs",13), e.get("lcolor", e.get("color","#5a6b7c")), out)
    out.append('</svg>')
    open(out_svg, "w", encoding="utf-8").write("\n".join(out))
    return W, H

def shot(svg, png, scale=2):
    import re
    s = open(svg, encoding="utf-8").read()
    W = int(re.search(r'width="(\d+)"', s).group(1))
    H = int(re.search(r'height="(\d+)"', s).group(1))
    ud = "/tmp/dia/chud-%d-%d" % (os.getpid(), int(__import__("time").time()*1000) % 100000)
    os.makedirs(ud, exist_ok=True)
    subprocess.run(["google-chrome","--headless=new","--no-sandbox","--disable-gpu",
                    "--user-data-dir="+ud,"--hide-scrollbars","--allow-file-access-from-files",
                    "--force-device-scale-factor=%d"%scale,
                    "--window-size=%d,%d"%(W,H),
                    "--screenshot="+png, "file://"+svg],
                   capture_output=True, timeout=120)
    from PIL import Image
    im = Image.open(png)
    # 裁掉可能多出的空白
    return im.size

def pt(canvas_w, fs, disp=660):
    return fs * disp * 0.75 / canvas_w

"""drawio-arch 辅助库：用 Python 生成 drawio 图。

用法：
    from lib import Diagram
    d = Diagram("架构图")
    d.box("u_foo", "u_foo｜模块 :1234", 20, 40, 200, 90, "mod")
    d.txt("t1", "hdr_data[1023:0]", 240, 60, 180, 40, mono=True)
    d.edge("e1", "u_foo", "t1", "s_axis_tdata")
    d.save("out.drawio")
"""
import xml.etree.ElementTree as ET

# 五类配色
PALETTE = {
    "mod":  ("#eaf2fb", "#4a7fb5"),   # 现有 RTL 模块
    "new":  ("#eaf7ee", "#4a9d6a"),   # 我方新建模块
    "mem":  ("#fdf6e3", "#b8952e"),   # 存储/表
    "dec":  ("#fdeee6", "#b8622a"),   # 判定/分支
    "ext":  ("#f2f0f8", "#7a6ea8"),   # 外部接口
    "chg":  ("#fff5f5", "#c00000"),   # 改动点（配 dashed）
}


class Diagram:
    def __init__(self, name="diagram", width=1654, height=1169):
        self.root = ET.Element("mxfile", {"host": "Electron"})
        self.dg = ET.SubElement(self.root, "diagram", {"name": name, "id": "d1"})
        self.m = ET.SubElement(self.dg, "mxGraphModel", {
            "dx": "1200", "dy": "900", "grid": "1", "gridSize": "10",
            "guides": "1", "tooltips": "1", "connect": "1", "arrows": "1",
            "fold": "1", "page": "1", "pageScale": "1",
            "pageWidth": str(width), "pageHeight": str(height),
            "math": "0", "shadow": "0"})
        self.rc = ET.SubElement(self.m, "root")
        ET.SubElement(self.rc, "mxCell", {"id": "0"})
        ET.SubElement(self.rc, "mxCell", {"id": "1", "parent": "0"})
        self._n = 0

    # ---------- 元素 ----------
    def box(self, i, val, x, y, w, h, kind="mod", pad=5, dash=False,
            align="center", valign="middle", fs=11, sw=1.4):
        """画方框。kind 取 PALETTE 键；dash=True 表示待建/改动。"""
        fill, stroke = PALETTE[kind]
        st = (f"rounded=1;arcSize=6;whiteSpace=wrap;html=1;align={align};"
              f"verticalAlign={valign};spacing={pad};fontSize={fs};"
              f"fillColor={fill};strokeColor={stroke};strokeWidth={sw};")
        if dash:
            st += "dashed=1;dashPattern=6 4;"
        c = ET.SubElement(self.rc, "mxCell",
                          {"id": i, "value": val, "style": st,
                           "vertex": "1", "parent": "1"})
        ET.SubElement(c, "mxGeometry", {"x": str(x), "y": str(y),
                                       "width": str(w), "height": str(h),
                                       "as": "geometry"})
        return i

    def frame(self, i, title, x, y, w, h, fs=15):
        """父模块框：透明底 + 标题停左上，子元素放进来不会被盖住。"""
        val = (f"<div style='font-size:{fs}px;font-weight:bold;'>{title}</div>")
        return self.box(i, val, x, y, w, h, "mod", pad=8, dash=False,
                        align="left", valign="top", sw=2.5) or None

    def txt(self, i, val, x, y, w, h, mono=False, fs=10, align="left", color="#333"):
        """纯文本：逻辑、信号、说明一律用这个，不要画框。"""
        ff = "font-family:monospace;" if mono else ""
        st = (f"text;html=1;align={align};verticalAlign=middle;spacing=2;"
              f"fontSize={fs};fontColor={color};{ff}")
        c = ET.SubElement(self.rc, "mxCell",
                          {"id": i, "value": val, "style": st,
                           "vertex": "1", "parent": "1"})
        ET.SubElement(c, "mxGeometry", {"x": str(x), "y": str(y),
                                       "width": str(w), "height": str(h),
                                       "as": "geometry"})
        return i

    def edge(self, i, s, t, label="", color="#4a4a4a", dash=False, fs=9):
        st = ("edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;"
              f"endSize=6;strokeWidth=1.2;strokeColor={color};fontSize={fs};"
              "labelBackgroundColor=#ffffff;")
        if dash:
            st += "dashed=1;"
        c = ET.SubElement(self.rc, "mxCell",
                          {"id": i, "value": label, "style": st,
                           "edge": "1", "parent": "1", "source": s, "target": t})
        ET.SubElement(c, "mxGeometry", {"relative": "1", "as": "geometry"})
        return i

    def save(self, path):
        ET.ElementTree(self.root).write(path, encoding="utf-8", xml_declaration=False)
        print(f"written {path}")


def M(text, color="#333", size=9):
    """等宽小字（信号名用）。"""
    return (f"<div style='font-family:monospace;font-size:{size}px;"
            f"color:{color};'>{text}</div>")


def export_cmd(drawio_path, png_path, scale=2):
    """打印导出命令（sandbox 下需 danger-full-access）。"""
    import random
    return (f'DISPLAY=:0 /home/s/Applications/drawio/squashfs-root/AppRun '
            f'--no-sandbox --disable-dev-shm-usage --disable-gpu '
            f'--user-data-dir=/tmp/dio-{random.randint(1000,9999)} '
            f'--export --format png --scale {scale} '
            f'--output "{png_path}" "{drawio_path}"')


# ---------- 样式辅助 ----------
LEVELS = {"L1": 18, "L2": 15, "L3": 13, "L4": 10, "L5": 9}


def title(d, i, text, x=20, y=10, w=900):
    """L1 图标题，只在左上角出现一次。"""
    return d.txt(i, f"<div style='font-size:{LEVELS['L1']}px;font-weight:bold;'>{text}</div>",
                 x, y, w, 32, fs=LEVELS["L1"])


def section(d, i, text, x, y, w=900):
    """L2 区块标题，无框。"""
    return d.txt(i, f"<div style='font-size:{LEVELS['L2']}px;font-weight:bold;color:#c00000;'>{text}</div>",
                 x, y, w, 28, fs=LEVELS["L2"])


def legend(d, i, items, x, y):
    """图例：items = [(色值, 文字), ...]，12×12 小方块 + 9px 文字。"""
    rows = []
    for color, label in items:
        rows.append(f"<span style='background:{color};display:inline-block;"
                    f"width:12px;height:12px;border:1px solid #999;'></span>"
                    f"&nbsp;{label}&nbsp;&nbsp;")
    val = "<div style='font-size:9px;'>" + "".join(rows) + "</div>"
    return d.txt(i, val, x, y, 600, 24, fs=9)


def modbox(self, i, name, desc="", x=0, y=0, w=200, h=100, kind="mod", fs=12):
    """模块框：名字居中（无描述）或中上（有描述）。

    name 只写例化名；desc 写行号/功能，可含简单 HTML。
    有描述时用 spacingTop = 框高×0.22 把名字压到中上位置，描述跟在下面。
    """
    fill, stroke = PALETTE[kind]
    if desc:
        top = max(8, int(h * 0.22))
        val = (f"<div style='font-size:{fs}px;font-weight:bold;'>{name}</div>"
               f"<div style='font-size:9px;color:#777;margin-top:3px;'>{desc}</div>")
        st = (f"rounded=1;arcSize=6;whiteSpace=wrap;html=1;align=center;"
              f"verticalAlign=top;spacingTop={top};spacingLeft=6;spacingRight=6;"
              f"fontSize={fs};fillColor={fill};strokeColor={stroke};strokeWidth=1.4;")
    else:
        val = f"<div style='font-size:{fs}px;font-weight:bold;'>{name}</div>"
        st = (f"rounded=1;arcSize=6;whiteSpace=wrap;html=1;align=center;"
              f"verticalAlign=middle;spacing=6;fontSize={fs};"
              f"fillColor={fill};strokeColor={stroke};strokeWidth=1.4;")
    c = ET.SubElement(self.rc, "mxCell",
                      {"id": i, "value": val, "style": st,
                       "vertex": "1", "parent": "1"})
    ET.SubElement(c, "mxGeometry", {"x": str(x), "y": str(y),
                                   "width": str(w), "height": str(h),
                                   "as": "geometry"})
    return i


Diagram.modbox = modbox


def membox(self, i, name, cap, ports="", lat="", x=0, y=0, w=200, h=110):
    """存储器框（SRAM/FIFO/寄存器堆）。

    形状用圆角矩形（不用圆柱），内部画 3 条淡横线表示存储阵列。
    必须标：容量 cap（如 "8192 × 32 b"）、端口 ports（如 "单口"）、读延迟 lat（如 "1 拍读"）。
    """
    fill, stroke = PALETTE["mem"]
    spec = "　".join([p for p in (cap, ports, lat) if p])
    val = (f"<div style='font-size:12px;font-weight:bold;'>{name}</div>"
           f"<div style='font-size:9px;color:#8a6d1f;margin-top:2px;'>{spec}</div>"
           "<div style='border-top:1px solid #b8952e;margin:4px 8px 2px 8px;'></div>"
           "<div style='border-top:1px solid #e8dcc0;margin:3px 8px 0 8px;'></div>"
           "<div style='border-top:1px solid #e8dcc0;margin:3px 8px 0 8px;'></div>"
           "<div style='border-top:1px solid #e8dcc0;margin:3px 8px 0 8px;'></div>")
    st = (f"rounded=1;arcSize=6;whiteSpace=wrap;html=1;align=center;"
          f"verticalAlign=top;spacingTop=8;spacingLeft=6;spacingRight=6;"
          f"fontSize=12;fillColor={fill};strokeColor={stroke};strokeWidth=1.4;")
    c = ET.SubElement(self.rc, "mxCell",
                      {"id": i, "value": val, "style": st,
                       "vertex": "1", "parent": "1"})
    ET.SubElement(c, "mxGeometry", {"x": str(x), "y": str(y),
                                   "width": str(w), "height": str(h),
                                   "as": "geometry"})
    return i


Diagram.membox = membox

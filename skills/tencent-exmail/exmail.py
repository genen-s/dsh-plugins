#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""腾讯企业邮（exmail.qq.com）收发信 CLI —— 供 DSH agent 与命令行使用。

零第三方依赖（仅 Python 3.9+ 标准库）。

子命令：
  probe    仅测网络与 TLS 连通（不登录）
  status   登录自检：文件夹数 + 收件箱统计
  folders  列出邮件文件夹
  list     列出邮件（--unread / --limit N / --since DD-Mon-YYYY）
  search   按 IMAP 搜索表达式检索（例：FROM boss@x.com SINCE 01-Sep-2026）
  read     读取指定 UID 的邮件（--save-attachments DIR）
  send     发信（--to/--subject/--body|--body-file [--html] [--attach F]...）
  mark     标记已读/未读（--unseen）

通用选项（可写在子命令之前或之后）：
  --json            JSON 输出，便于 agent 解析
  --mailbox   M     指定文件夹（默认 INBOX 或配置文件值）
  --config    PATH  指定配置文件

配置优先级（高 -> 低）：
  1. 环境变量 TENCENT_EXMAIL_USER / TENCENT_EXMAIL_AUTH
  2. 配置文件（默认 ~/.dsh/tencent-exmail/config.json，其次脚本同目录 config.json）
  3. ~/.dsh/.credentials.yaml 的 refs: TENCENT_EXMAIL_USER / TENCENT_EXMAIL_AUTH

配置文件字段（未写字段取默认值）：
  user / auth / displayName
  imapHost=imap.exmail.qq.com  imapPort=993
  smtpHost=smtp.exmail.qq.com  smtpPort=465  smtpSecurity=ssl|starttls
  mailbox=INBOX  timeout=30
"""

from __future__ import annotations

import argparse
import base64
import email
import email.policy
import email.utils
import imaplib
import json
import mimetypes
import os
import re
import shlex
import smtplib
import ssl
import sys
from email.header import Header
from email.message import EmailMessage
from html.parser import HTMLParser
from pathlib import Path

VERSION = "0.1.0"

SCRIPT_DIR = Path(__file__).resolve().parent
CONFIG_PATHS = (
    Path.home() / ".dsh" / "tencent-exmail" / "config.json",
    SCRIPT_DIR / "config.json",
)
CREDENTIALS_FILE = Path.home() / ".dsh" / ".credentials.yaml"

DEFAULTS = {
    "user": "",
    "auth": "",
    "displayName": "",
    "imapHost": "imap.exmail.qq.com",
    "imapPort": 993,
    "smtpHost": "smtp.exmail.qq.com",
    "smtpPort": 465,
    "smtpSecurity": "ssl",
    "mailbox": "INBOX",
    "timeout": 30,
}

AUTH_HINT = (
    "腾讯企业邮要求：网页邮箱「设置 -> 收发信设置」开启 IMAP/SMTP 服务，"
    "并在「设置 -> 邮箱绑定/客户端专用密码」生成客户端专用密码（不是网页登录密码）。"
)


def die(msg: str, code: int = 1):
    print("[exmail] " + msg, file=sys.stderr)
    sys.exit(code)


def emit(args, payload, lines=None):
    """--json 时输出 JSON，否则输出人类可读文本（lines 缺省回退 JSON）。"""
    if getattr(args, "json", False):
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    elif lines is not None:
        print(lines if isinstance(lines, str) else "\n".join(lines))
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------- config ----

def read_credentials_refs() -> dict:
    """从 ~/.dsh/.credentials.yaml 的 refs: 段读取键值（值的原样文本）。"""
    refs = {}
    if not CREDENTIALS_FILE.is_file():
        return refs
    try:
        lines = CREDENTIALS_FILE.read_text(encoding="utf-8").splitlines()
    except Exception:
        return refs
    in_refs = False
    for line in lines:
        if re.match(r"^refs:\s*$", line):
            in_refs = True
            continue
        if in_refs:
            if line and not line.startswith(" "):
                break
            m = re.match(r"^\s+([A-Za-z0-9_]+):\s*(.+?)\s*$", line)
            if m:
                refs[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return refs


def load_config(args) -> dict:
    cfg = dict(DEFAULTS)
    paths = [Path(args.config).expanduser()] if getattr(args, "config", None) else CONFIG_PATHS
    for path in paths:
        if path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except Exception as exc:
                die("配置文件解析失败：" + str(path) + " —— " + str(exc))
            if isinstance(data, dict):
                cfg.update({k: v for k, v in data.items() if v not in (None, "")})
            cfg["_configPath"] = str(path)
            break
    refs = read_credentials_refs()
    if not cfg.get("user"):
        cfg["user"] = refs.get("TENCENT_EXMAIL_USER", "")
    if not cfg.get("auth"):
        cfg["auth"] = refs.get("TENCENT_EXMAIL_AUTH", "")
    if os.environ.get("TENCENT_EXMAIL_USER"):
        cfg["user"] = os.environ["TENCENT_EXMAIL_USER"]
    if os.environ.get("TENCENT_EXMAIL_AUTH"):
        cfg["auth"] = os.environ["TENCENT_EXMAIL_AUTH"]
    if getattr(args, "mailbox", None):
        cfg["mailbox"] = args.mailbox
    return cfg


def require_auth(cfg: dict):
    if not cfg.get("user") or not cfg.get("auth"):
        die(
            "缺少邮箱账号或客户端专用密码。请创建 ~/.dsh/tencent-exmail/config.json：\n"
            '  {"user": "you@company.com", "auth": "客户端专用密码", "displayName": "你的名字"}\n'
            "并执行 chmod 600 ~/.dsh/tencent-exmail/config.json。\n" + AUTH_HINT,
            code=3,
        )


# ------------------------------------------------------------------- imap ----

def utf7_encode(name: str) -> str:
    """IMAP modified UTF-7（RFC 3501）编码；纯可打印 ASCII 原样返回。"""
    if all(0x20 <= ord(ch) <= 0x7E for ch in name):
        return name
    out = []
    buf = []

    def flush():
        if not buf:
            return
        data = "".join(buf).encode("utf-16-be")
        b64 = base64.b64encode(data).decode("ascii").rstrip("=").replace("/", ",")
        out.append("&" + b64 + "-")
        buf.clear()

    for ch in name:
        code = ord(ch)
        if ch == "&":
            flush()
            out.append("&-")
        elif 0x20 <= code <= 0x7E:
            flush()
            out.append(ch)
        else:
            buf.append(ch)
    flush()
    return "".join(out)


def utf7_decode(name: str) -> str:
    """IMAP modified UTF-7 解码；未编码内容原样保留。"""
    out = []
    i = 0
    while i < len(name):
        ch = name[i]
        if ch != "&":
            out.append(ch)
            i += 1
            continue
        j = name.find("-", i)
        if j < 0:
            out.append(ch)
            i += 1
            continue
        chunk = name[i + 1:j]
        if not chunk:
            out.append("&")
        else:
            b64 = chunk.replace(",", "/")
            b64 += "=" * (-len(b64) % 4)
            try:
                out.append(base64.b64decode(b64).decode("utf-16-be", "replace"))
            except Exception:
                out.append(name[i:j + 1])
        i = j + 1
    return "".join(out)


def capability_names(conn) -> list:
    names = []
    for cap in getattr(conn, "capabilities", ()) or ():
        if isinstance(cap, (bytes, bytearray)):
            names.append(bytes(cap).decode("ascii", "replace"))
        else:
            names.append(str(cap))
    return names


def imap_connect(cfg: dict) -> imaplib.IMAP4_SSL:
    ctx = ssl.create_default_context()
    try:
        conn = imaplib.IMAP4_SSL(
            cfg["imapHost"], int(cfg["imapPort"]), ssl_context=ctx, timeout=float(cfg["timeout"])
        )
    except Exception as exc:
        die("IMAP 连接失败 " + cfg["imapHost"] + ":" + str(cfg["imapPort"]) + " —— " + str(exc))
    try:
        if "ID" in capability_names(conn):
            try:
                conn.xatom("ID", '("name" "dsh-exmail" "version" "' + VERSION + '")')
            except Exception:
                pass
        conn.login(cfg["user"], cfg["auth"])
    except imaplib.IMAP4.error as exc:
        try:
            conn.logout()
        except Exception:
            pass
        detail = str(exc)
        extra = " " + AUTH_HINT if ("LOGIN" in detail.upper() or "AUTH" in detail.upper()) else ""
        die("IMAP 登录失败：" + detail + extra)
    return conn


def imap_select(conn, cfg: dict, readonly: bool = True, mailbox: str | None = None):
    box = mailbox or cfg["mailbox"]
    typ, data = conn.select(utf7_encode(box), readonly=readonly)
    if typ != "OK":
        die("无法打开文件夹 " + box + "：" + str(data))
    return data


def logout_quietly(conn):
    try:
        conn.logout()
    except Exception:
        pass


def list_folders(conn) -> list:
    typ, data = conn.list()
    folders = []
    for line in data or ():
        if line is None:
            continue
        text = line.decode("utf-8", "replace") if isinstance(line, (bytes, bytearray)) else str(line)
        m = re.match(r'\((?P<flags>[^)]*)\)\s+"(?P<delim>[^"]*)"\s+(?P<name>.+)$', text)
        if not m:
            continue
        name = m.group("name").strip()
        if name.startswith('"') and name.endswith('"'):
            name = name[1:-1].replace('\\"', '"')
        folders.append({"name": utf7_decode(name), "flags": m.group("flags").split()})
    return folders


def iter_fetch(data):
    """把 imaplib FETCH 响应拆成 (meta_bytes, payload_bytes|None) 序列。"""
    meta = None
    for part in data or ():
        if part is None:
            continue
        if isinstance(part, tuple):
            if meta is not None:
                yield meta, None
                meta = None
            yield part[0], part[1]
            continue
        if isinstance(part, (bytes, bytearray)):
            blob = bytes(part)
            if not blob.strip() or blob.strip() == b")":
                continue
            if re.match(rb"^\d+ \(", blob):
                if meta is not None:
                    yield meta, None
                meta = blob
            else:
                yield meta, blob
                meta = None
    if meta is not None:
        yield meta, None


def parse_header_block(raw: bytes) -> dict:
    if not raw:
        return {}
    msg = email.message_from_bytes(raw, policy=email.policy.default)

    def get(name):
        value = msg.get(name)
        return str(value).strip() if value else ""

    return {
        "from": get("From"),
        "to": get("To"),
        "cc": get("Cc"),
        "subject": get("Subject"),
        "date": get("Date"),
        "messageId": get("Message-ID"),
    }


def display_date(raw: str) -> str:
    try:
        dt = email.utils.parsedate_to_datetime(raw)
        if dt is None:
            return raw
        return dt.astimezone().strftime("%Y-%m-%d %H:%M")
    except Exception:
        return raw


class _TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.chunks = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._skip += 1
        elif tag in ("br", "p", "div", "tr", "li", "h1", "h2", "h3", "table"):
            self.chunks.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self.chunks.append(data)

    def text(self) -> str:
        raw = "".join(self.chunks)
        raw = re.sub(r"[ \t\r\f\v]+", " ", raw)
        raw = re.sub(r"\n\s*\n\s*\n+", "\n\n", raw)
        return raw.strip()


def html_to_text(html: str) -> str:
    parser = _TextExtractor()
    try:
        parser.feed(html)
    except Exception:
        return html
    return parser.text()


def safe_text(part) -> str:
    value = None
    try:
        value = part.get_content()
    except Exception:
        value = None
    if value is None:
        value = part.get_payload(decode=True)
    if isinstance(value, bytes):
        charset = part.get_content_charset() or "utf-8"
        try:
            return value.decode(charset, "replace")
        except Exception:
            return value.decode("utf-8", "replace")
    return str(value)


def extract_body(msg):
    texts, htmls, attachments = [], [], []
    parts = msg.walk() if msg.is_multipart() else [msg]
    for part in parts:
        ctype = part.get_content_type()
        disp = part.get_content_disposition()
        if disp == "attachment" or (part.get_filename() and ctype not in ("text/plain", "text/html")):
            attachments.append(part)
            continue
        if ctype == "text/plain":
            texts.append(safe_text(part))
        elif ctype == "text/html":
            htmls.append(safe_text(part))
    return texts, htmls, attachments


def fetch_rows(conn, uids: list, limit: int):
    chosen = uids[-max(1, int(limit)):]
    seq = b",".join(chosen).decode("ascii")
    typ, data = conn.uid(
        "fetch", seq, "(UID FLAGS RFC822.SIZE BODY.PEEK[HEADER.FIELDS (DATE FROM TO CC SUBJECT MESSAGE-ID)])"
    )
    rows = []
    for meta, payload in iter_fetch(data):
        if not meta:
            continue
        mu = re.search(rb"UID (\d+)", meta)
        if not mu:
            continue
        mf = re.search(rb"FLAGS \(([^)]*)\)", meta)
        ms = re.search(rb"RFC822\.SIZE (\d+)", meta)
        hdr = parse_header_block(payload or b"")
        rows.append(
            {
                "uid": int(mu.group(1)),
                "seen": b"\\Seen" in (mf.group(1) if mf else b""),
                "size": int(ms.group(1)) if ms else None,
                "from": hdr.get("from", ""),
                "to": hdr.get("to", ""),
                "subject": hdr.get("subject", ""),
                "date": hdr.get("date", ""),
            }
        )
    rows.sort(key=lambda r: r["uid"])
    return rows


# --------------------------------------------------------------- commands ----

def cmd_probe(args, cfg):
    result = {"imap": {}, "smtp": {}}
    try:
        ctx = ssl.create_default_context()
        conn = imaplib.IMAP4_SSL(
            cfg["imapHost"], int(cfg["imapPort"]), ssl_context=ctx, timeout=float(cfg["timeout"])
        )
        result["imap"] = {
            "host": cfg["imapHost"],
            "port": cfg["imapPort"],
            "ok": True,
            "capabilities": sorted(capability_names(conn)),
        }
        logout_quietly(conn)
    except Exception as exc:
        result["imap"] = {"host": cfg["imapHost"], "port": cfg["imapPort"], "ok": False, "error": str(exc)}
    try:
        smtp = smtplib.SMTP_SSL(cfg["smtpHost"], int(cfg["smtpPort"]), timeout=float(cfg["timeout"]))
        smtp.ehlo()
        auth = smtp.esmtp_features.get("auth", "")
        result["smtp"] = {
            "host": cfg["smtpHost"],
            "port": cfg["smtpPort"],
            "ok": True,
            "auth": [x for x in re.split(r"[\s,]+", auth.strip()) if x],
        }
        smtp.quit()
    except Exception as exc:
        result["smtp"] = {"host": cfg["smtpHost"], "port": cfg["smtpPort"], "ok": False, "error": str(exc)}
    ok = bool(result["imap"].get("ok") and result["smtp"].get("ok"))
    lines = [
        "IMAP " + cfg["imapHost"] + ":" + str(cfg["imapPort"]) + " -> " + ("OK" if result["imap"].get("ok") else "FAIL"),
        "SMTP " + cfg["smtpHost"] + ":" + str(cfg["smtpPort"]) + " -> " + ("OK" if result["smtp"].get("ok") else "FAIL"),
    ]
    if not result["imap"].get("ok"):
        lines.append("IMAP 错误：" + str(result["imap"].get("error")))
    if not result["smtp"].get("ok"):
        lines.append("SMTP 错误：" + str(result["smtp"].get("error")))
    emit(args, {"ok": ok, **result}, lines)
    if not ok:
        sys.exit(1)


def cmd_status(args, cfg):
    require_auth(cfg)
    conn = imap_connect(cfg)
    try:
        folders = list_folders(conn)
        conn.select("INBOX", readonly=True)
        typ, data = conn.search(None, "ALL")
        total = len(data[0].split()) if data and data[0] else 0
        typ, data = conn.search(None, "UNSEEN")
        unseen = len(data[0].split()) if data and data[0] else 0
    finally:
        logout_quietly(conn)
    payload = {
        "ok": True,
        "user": cfg["user"],
        "configPath": cfg.get("_configPath", ""),
        "folderCount": len(folders),
        "inbox": {"total": total, "unseen": unseen},
        "folders": [f["name"] for f in folders],
    }
    lines = [
        "登录成功：" + cfg["user"] + ("（配置：" + cfg["_configPath"] + "）" if cfg.get("_configPath") else ""),
        "文件夹 " + str(len(folders)) + " 个；收件箱 " + str(total) + " 封（未读 " + str(unseen) + "）",
        "文件夹：" + "、".join(f["name"] for f in folders[:12]) + (" …" if len(folders) > 12 else ""),
    ]
    emit(args, payload, lines)


def cmd_folders(args, cfg):
    require_auth(cfg)
    conn = imap_connect(cfg)
    try:
        folders = list_folders(conn)
    finally:
        logout_quietly(conn)
    emit(args, {"folders": folders}, [f["name"] + "  [" + ", ".join(f["flags"]) + "]" for f in folders])


def cmd_list(args, cfg):
    require_auth(cfg)
    conn = imap_connect(cfg)
    try:
        imap_select(conn, cfg, readonly=True)
        criteria = ["UNSEEN"] if args.unread else ["ALL"]
        if args.since:
            criteria += ["SINCE", args.since]
        typ, data = conn.uid("search", None, *criteria)
        if typ != "OK":
            die("检索失败：" + str(data))
        uids = data[0].split() if data and data[0] else []
        if not uids:
            emit(args, {"mailbox": cfg["mailbox"], "total": 0, "messages": []}, "（无匹配邮件）")
            return
        rows = fetch_rows(conn, uids, args.limit)
    finally:
        logout_quietly(conn)
    payload = {"mailbox": cfg["mailbox"], "total": len(uids), "returned": len(rows), "messages": rows}
    lines = ["文件夹 " + cfg["mailbox"] + "：" + str(len(uids)) + " 封匹配，显示 " + str(len(rows)) + " 封（uid 升序）"]
    for r in rows:
        lines.append(("  " if r["seen"] else "● ") + "UID " + str(r["uid"]) + "  " + display_date(r["date"]) + " | " + r["from"] + " | " + r["subject"])
    emit(args, payload, lines)


def cmd_search(args, cfg):
    require_auth(cfg)
    expression = " ".join(args.expression)
    tokens = shlex.split(expression)
    if not tokens:
        die("搜索表达式为空（示例：FROM boss@x.com SINCE 01-Sep-2026）")
    conn = imap_connect(cfg)
    try:
        imap_select(conn, cfg, readonly=True)
        typ, data = conn.uid("search", None, *tokens)
        if typ != "OK":
            die("检索失败：" + str(data))
        uids = data[0].split() if data and data[0] else []
        if not uids:
            emit(args, {"mailbox": cfg["mailbox"], "query": expression, "total": 0, "messages": []}, "（无匹配邮件）")
            return
        rows = fetch_rows(conn, uids, args.limit)
    finally:
        logout_quietly(conn)
    payload = {"mailbox": cfg["mailbox"], "query": expression, "total": len(uids), "returned": len(rows), "messages": rows}
    lines = ["搜索 " + expression + "：" + str(len(uids)) + " 封匹配，显示 " + str(len(rows)) + " 封"]
    for r in rows:
        lines.append(("  " if r["seen"] else "● ") + "UID " + str(r["uid"]) + "  " + display_date(r["date"]) + " | " + r["from"] + " | " + r["subject"])
    emit(args, payload, lines)


def cmd_read(args, cfg):
    require_auth(cfg)
    conn = imap_connect(cfg)
    try:
        imap_select(conn, cfg, readonly=True)
        typ, data = conn.uid("fetch", str(args.uid), "(UID FLAGS BODY.PEEK[])")
        raw = None
        for _meta, payload in iter_fetch(data):
            if payload:
                raw = payload
                break
        if raw is None:
            die("未找到 UID " + str(args.uid) + "（文件夹 " + cfg["mailbox"] + "）")
    finally:
        logout_quietly(conn)
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    texts, htmls, attachments = extract_body(msg)
    text = "\n\n".join(t.strip() for t in texts if t and t.strip())
    html = "\n".join(h for h in htmls if h)
    if not text and html and not args.html_raw:
        text = html_to_text(html) + "\n\n（以上由 HTML 正文转换而来；--html-raw 可查看 HTML 原文）"
    attach_info, saved = [], []
    for part in attachments:
        filename = part.get_filename() or "attachment.bin"
        payload = part.get_payload(decode=True) or b""
        info = {"filename": filename, "size": len(payload), "contentType": part.get_content_type()}
        if args.save_attachments:
            outdir = Path(args.save_attachments).expanduser()
            outdir.mkdir(parents=True, exist_ok=True)
            target = outdir / Path(filename).name
            target.write_bytes(payload)
            info["savedPath"] = str(target)
            saved.append(str(target))
        attach_info.append(info)

    def hget(name):
        value = msg.get(name)
        return str(value).strip() if value else ""

    payload_obj = {
        "uid": args.uid,
        "mailbox": cfg["mailbox"],
        "from": hget("From"),
        "to": hget("To"),
        "cc": hget("Cc"),
        "subject": hget("Subject"),
        "date": hget("Date"),
        "messageId": hget("Message-ID"),
        "attachments": attach_info,
        "savedAttachments": saved,
        "text": text,
        "html": html if args.html_raw else None,
    }
    lines = [
        "UID: " + str(args.uid),
        "From: " + payload_obj["from"],
        "To: " + payload_obj["to"],
        "Subject: " + payload_obj["subject"],
        "Date: " + display_date(payload_obj["date"]),
    ]
    if attach_info:
        lines.append("附件: " + "; ".join(a["filename"] + " (" + str(a["size"]) + " B)" for a in attach_info))
    lines.append("-" * 40)
    lines.append(text if text else "(无纯文本正文)")
    emit(args, payload_obj, lines)


def build_message(args, cfg) -> EmailMessage:
    to_list = [x.strip() for x in (args.to or "").split(",") if x.strip()]
    if not to_list:
        die("--to 不能为空（多个收件人用逗号分隔）")
    cc_list = [x.strip() for x in (args.cc or "").split(",") if x.strip()]
    bcc_list = [x.strip() for x in (args.bcc or "").split(",") if x.strip()]
    body = args.body
    if args.body_file:
        body = Path(args.body_file).expanduser().read_text(encoding="utf-8")
    if body is None and not sys.stdin.isatty():
        body = sys.stdin.read()
    if body is None:
        body = ""
    msg = EmailMessage()
    msg["Subject"] = args.subject if args.subject is not None else "(无主题)"
    if cfg.get("user"):
        name = cfg.get("displayName") or ""
        msg["From"] = email.utils.formataddr((str(Header(name, "utf-8")), cfg["user"])) if name else cfg["user"]
    msg["To"] = ", ".join(to_list)
    if cc_list:
        msg["Cc"] = ", ".join(cc_list)
    if bcc_list:
        msg["Bcc"] = ", ".join(bcc_list)
    if args.html:
        msg.set_content(body, subtype="html")
    else:
        msg.set_content(body)
    for path in args.attach or []:
        p = Path(path).expanduser()
        if not p.is_file():
            die("附件不存在：" + str(p))
        ctype, _ = mimetypes.guess_type(str(p))
        maintype, subtype = ctype.split("/", 1) if ctype else ("application", "octet-stream")
        msg.add_attachment(p.read_bytes(), maintype=maintype, subtype=subtype, filename=p.name)
    return msg, to_list, cc_list, bcc_list


def cmd_send(args, cfg):
    msg, to_list, cc_list, bcc_list = build_message(args, cfg)
    if args.dry_run:
        if args.json:
            emit(args, {"dryRun": True, "to": to_list, "cc": cc_list, "bcc": bcc_list, "subject": msg["Subject"], "mime": msg.as_string()})
        else:
            print(msg.as_string())
        return
    require_auth(cfg)
    ctx = ssl.create_default_context()
    try:
        if str(cfg["smtpSecurity"]).lower() == "starttls":
            smtp = smtplib.SMTP(cfg["smtpHost"], int(cfg["smtpPort"]), timeout=float(cfg["timeout"]))
            smtp.ehlo()
            smtp.starttls(context=ctx)
            smtp.ehlo()
        else:
            smtp = smtplib.SMTP_SSL(cfg["smtpHost"], int(cfg["smtpPort"]), timeout=float(cfg["timeout"]), context=ctx)
    except Exception as exc:
        die("SMTP 连接失败 " + cfg["smtpHost"] + ":" + str(cfg["smtpPort"]) + " —— " + str(exc))
    try:
        smtp.login(cfg["user"], cfg["auth"])
        smtp.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        die("SMTP 认证失败：" + str(exc) + " " + AUTH_HINT)
    except Exception as exc:
        die("发送失败：" + str(exc))
    finally:
        try:
            smtp.quit()
        except Exception:
            pass
    emit(
        args,
        {"ok": True, "from": cfg["user"], "to": to_list, "cc": cc_list, "bcc": bcc_list, "subject": msg["Subject"]},
        "已发送 -> " + ", ".join(to_list + cc_list + bcc_list) + " | " + str(msg["Subject"]),
    )


def cmd_mark(args, cfg):
    require_auth(cfg)
    conn = imap_connect(cfg)
    try:
        imap_select(conn, cfg, readonly=False)
        op = "-FLAGS" if args.unseen else "+FLAGS"
        typ, data = conn.uid("store", str(args.uid), op, "(\\Seen)")
        if typ != "OK":
            die("标记失败：" + str(data))
    finally:
        logout_quietly(conn)
    state = "未读" if args.unseen else "已读"
    emit(args, {"ok": True, "uid": args.uid, "seen": not args.unseen}, "UID " + str(args.uid) + " 已标记为" + state)


# ------------------------------------------------------------------- cli ----

def add_global_flags(parser, suppress: bool = False):
    parser.add_argument("--json", action="store_true", default=(argparse.SUPPRESS if suppress else False), help="JSON 输出")
    parser.add_argument("--mailbox", default=(argparse.SUPPRESS if suppress else None), help="目标文件夹（默认 INBOX）")
    parser.add_argument("--config", default=(argparse.SUPPRESS if suppress else None), help="配置文件路径")


def build_parser():
    parser = argparse.ArgumentParser(
        prog="exmail.py",
        description="腾讯企业邮（exmail.qq.com）收发信 CLI：probe/status/folders/list/search/read/send/mark",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--version", action="version", version="exmail.py " + VERSION)
    add_global_flags(parser)
    sub = parser.add_subparsers(dest="cmd", required=True)

    sp = sub.add_parser("probe", help="仅测网络与 TLS 连通（不登录）")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("status", help="登录自检")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("folders", help="列出邮件文件夹")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("list", help="列出邮件")
    sp.add_argument("--unread", action="store_true", help="只看未读")
    sp.add_argument("--limit", type=int, default=10, help="最多显示条数（默认 10）")
    sp.add_argument("--since", help="起始日期，IMAP 格式 DD-Mon-YYYY（如 01-Sep-2026）")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("search", help="IMAP 搜索表达式检索")
    sp.add_argument("expression", nargs="+", help="如 FROM boss@x.com SINCE 01-Sep-2026")
    sp.add_argument("--limit", type=int, default=20, help="最多显示条数（默认 20）")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("read", help="读取指定 UID 的邮件")
    sp.add_argument("uid", type=int)
    sp.add_argument("--save-attachments", metavar="DIR", help="把附件保存到目录")
    sp.add_argument("--html-raw", action="store_true", help="输出 HTML 正文原文（默认转纯文本）")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("send", help="发信")
    sp.add_argument("--to", required=True, help="收件人，逗号分隔")
    sp.add_argument("--cc", help="抄送，逗号分隔")
    sp.add_argument("--bcc", help="密送，逗号分隔")
    sp.add_argument("--subject", default="(无主题)")
    sp.add_argument("--body", help="正文文本；缺省时读 --body-file 或标准输入")
    sp.add_argument("--body-file", help="正文文件（UTF-8）")
    sp.add_argument("--html", action="store_true", help="正文按 HTML 发送")
    sp.add_argument("--attach", action="append", metavar="FILE", help="附件（可重复）")
    sp.add_argument("--dry-run", action="store_true", help="只生成 MIME 并打印，不实际发送")
    add_global_flags(sp, suppress=True)

    sp = sub.add_parser("mark", help="标记已读/未读")
    sp.add_argument("uid", type=int)
    sp.add_argument("--unseen", action="store_true", help="标记为未读（默认标记为已读）")
    add_global_flags(sp, suppress=True)

    return parser


HANDLERS = {
    "probe": cmd_probe,
    "status": cmd_status,
    "folders": cmd_folders,
    "list": cmd_list,
    "search": cmd_search,
    "read": cmd_read,
    "send": cmd_send,
    "mark": cmd_mark,
}


def main(argv=None):
    args = build_parser().parse_args(argv)
    cfg = load_config(args)
    HANDLERS[args.cmd](args, cfg)


if __name__ == "__main__":
    main()

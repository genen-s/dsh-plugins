#!/usr/bin/env python3
"""qq_send_file.py —— 用 QQ 官方机器人接口，把本地文件当文件卡片发到 QQ 单聊。

背景：DSH 的 QQ 通道自带「文件回传」从 2026-09-23 起一直失败（gateway.log 里 79 次
「文件回传失败」），文字能发、附件发不出。本脚本绕过那条坏路，直接走官方富媒体接口：
    upload_prepare → 分片 PUT → upload_part_finish → files(合并) → messages(msg_type=7)

用法：
    python3 scripts/qq_send_file.py <文件> [更多文件...] [--channel 名称] [--to OPENID] [--dry-run]

    --channel  频道名（小芯 / 小A / 小芯PTC），默认 小芯
    --to       目标用户 openid；默认取该频道的 ownerOpenId（即用户本人）
    --dry-run  只做到 upload_prepare 校验，不真正发出去

凭据来源（都是只读）：
    appId / ownerOpenId  ← ~/.dsh/dsh-im-connect/channels.json
    appSecret            ← ~/.dsh/.credentials.yaml 里的 im_connect_qq_<channelId>_appSecret

限制（QQ 侧硬规则）：单聊单文件 ≤ 200 MB；文件消息算主动消息，有频次/容量配额，
配额用尽会返回 40093002，脚本会把原文打出来。
"""
import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request

CHANNELS = os.path.expanduser('~/.dsh/dsh-im-connect/channels.json')
CREDS = os.path.expanduser('~/.dsh/.credentials.yaml')
TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken'
API = 'https://api.sgroup.qq.com'
MD5_10M_LEN = 10002432


def http(url, body=None, headers=None, method='POST', raw=None, timeout=180):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method,
                                 headers=headers or {'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except Exception as e:  # 网络层
        return 0, f'{type(e).__name__}: {e}'


def pick_channel(name):
    data = json.load(open(CHANNELS))['channels']
    for cid, ch in data.items():
        if ch.get('platform') != 'qq':
            continue
        if name in (ch.get('name'), cid):
            return cid, ch
    names = [f"{c.get('name')}({cid})" for c in data.values() if c.get('platform') == 'qq']
    sys.exit(f'找不到 QQ 频道 {name!r}，可选：{", ".join(names)}')


def app_secret(channel_id):
    txt = open(CREDS).read()
    m = re.search(rf'im_connect_{re.escape(channel_id)}_appSecret:\s*(\S+)', txt)
    if not m:
        sys.exit(f'凭据文件里没有 im_connect_{channel_id}_appSecret')
    return m.group(1)


def get_token(app_id, secret):
    st, txt = http(TOKEN_URL, {'appId': app_id, 'clientSecret': secret})
    if st != 200:
        sys.exit(f'取 access_token 失败 [{st}] {txt[:200]}')
    tok = json.loads(txt).get('access_token')
    if not tok:
        sys.exit(f'取 access_token 失败：{txt[:200]}')
    return tok


def send_one(path, hdr, openid, dry_run=False):
    size = os.path.getsize(path)
    name = os.path.basename(path)
    if size > 200 * 1024 * 1024:
        return False, f'超过 QQ 单文件 200 MB 上限：{size/1048576:.1f} MB'
    blob = open(path, 'rb').read()

    # 1) 预上传
    st, txt = http(f'{API}/v2/users/{openid}/upload_prepare', {
        'file_type': 4,
        'file_size': str(size),
        'file_name': name,
        'md5': hashlib.md5(blob).hexdigest(),
        'sha1': hashlib.sha1(blob).hexdigest(),
        'md5_10m': hashlib.md5(blob[:MD5_10M_LEN]).hexdigest(),
    }, hdr)
    if st != 200:
        return False, f'预上传失败 [{st}] {txt[:200]}'
    prep = json.loads(txt)
    upload_id, parts = prep['upload_id'], prep.get('parts') or []
    if dry_run:
        return True, f'[dry-run] 预上传通过，{len(parts)} 个分片，block={prep.get("block_size")}'

    # 2) 逐片 PUT + 确认（按服务端给的 index / block_size 走）
    at = 0
    for part in parts:
        n = int(part['block_size'])
        chunk = blob[at:at + n]
        at += len(chunk)
        st, txt = http(part['presigned_url'], raw=chunk, method='PUT',
                       headers={'Content-Length': str(len(chunk))})
        if st not in (200, 201):
            return False, f'分片 {part["index"]} PUT 失败 [{st}] {txt[:150]}'
        st, txt = http(f'{API}/v2/users/{openid}/upload_part_finish', {
            'upload_id': upload_id,
            'part_index': part['index'],
            'block_size': str(len(chunk)),
            'md5': hashlib.md5(chunk).hexdigest(),
        }, hdr)
        if st != 200:
            return False, f'分片 {part["index"]} 确认失败 [{st}] {txt[:150]}'

    # 3) 合并拿 file_info
    st, txt = http(f'{API}/v2/users/{openid}/files', {'upload_id': upload_id}, hdr)
    if st != 200:
        return False, f'合并失败 [{st}] {txt[:200]}'
    file_info = json.loads(txt).get('file_info')
    if not file_info:
        return False, f'合并未返回 file_info：{txt[:200]}'

    # 4) 发文件消息
    st, txt = http(f'{API}/v2/users/{openid}/messages',
                   {'msg_type': 7, 'media': {'file_info': file_info}, 'msg_seq': 1, 'content': ''}, hdr)
    if st != 200:
        return False, f'发送失败 [{st}] {txt[:250]}'
    return True, f'已发送 {name}（{size/1024:.0f} KB，{len(parts)} 片）'


def main():
    ap = argparse.ArgumentParser(description='把本地文件发到 QQ 单聊（QQ 官方机器人接口）')
    ap.add_argument('files', nargs='+', help='要发送的本地文件路径')
    ap.add_argument('--channel', default='小芯', help='频道名，默认 小芯')
    ap.add_argument('--to', help='目标 openid，默认取频道归属用户')
    ap.add_argument('--dry-run', action='store_true', help='只校验不发送')
    a = ap.parse_args()

    cid, ch = pick_channel(a.channel)
    cfg = ch.get('config') or {}
    app_id = cfg.get('appId')
    openid = a.to or cfg.get('ownerOpenId')
    if not app_id or not openid:
        sys.exit('频道缺少 appId 或 ownerOpenId，用 --to 指定目标 openid')
    hdr = {'Authorization': f'QQBot {get_token(app_id, app_secret(cid))}',
           'Content-Type': 'application/json'}

    ok_all = True
    for f in a.files:
        p = os.path.abspath(os.path.expanduser(f))
        if not os.path.isfile(p):
            print(f'✗ {f}: 文件不存在')
            ok_all = False
            continue
        ok, msg = send_one(p, hdr, openid, a.dry_run)
        print(('✓ ' if ok else '✗ ') + msg)
        ok_all &= ok
    sys.exit(0 if ok_all else 1)


if __name__ == '__main__':
    main()

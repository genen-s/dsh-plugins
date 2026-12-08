#!/usr/bin/env python3
"""把今日工作台的某一天导出成一份 Markdown 计划快照。

用法：
  python3 export_plan.py                 # 导出今天（按本机时区）
  python3 export_plan.py 2026-11-19      # 导出指定日期
  python3 export_plan.py 2026-11-19 out/2026-11-19.md

数据来源：DSH 存储文件 ~/.dsh/storages/day_workbench_store.json
（只读，不改任何东西。）
"""
import json
import os
import sys
from datetime import datetime

STORE = os.path.expanduser('~/.dsh/storages/day_workbench_store.json')

STATUS_ZH = {
    'todo': '待办', 'doing': '进行中', 'review': '待审',
    'done': '已完成', 'blocked': '受阻', 'dropped': '放弃',
}
PRIORITY_ZH = {'high': '高', 'mid': '中', 'low': '低'}
FEAS_ZH = {'ok': '可行', 'risky': '有风险'}


def load(date):
    with open(STORE, encoding='utf-8') as f:
        data = json.load(f)
    tables = data.get('tables', {})
    plan = (tables.get('plans') or {}).get(date)
    tasks = tables.get('tasks') or {}
    if not plan:
        sys.exit(f'没有 {date} 的计划')
    return plan, tasks


def render(date, plan, tasks):
    ids = plan.get('taskIds') or []
    rows = [tasks[t] for t in ids if t in tasks]

    done_tasks = sum(1 for t in rows if t.get('status') in ('done', 'dropped'))
    pts_all = sum(len(t.get('points') or []) for t in rows)
    pts_done = sum(1 for t in rows for p in (t.get('points') or []) if p.get('status') == 'done')
    review = sum(1 for t in rows if t.get('status') == 'review')

    out = []
    out.append(f'# 今日工作计划 · {date}')
    out.append('')
    if plan.get('goal'):
        out.append(f'**主线**：{plan["goal"]}')
        out.append('')
    stat = f'任务 {done_tasks}/{len(rows)}'
    if pts_all:
        stat += f' · 执行点 {pts_done}/{pts_all}'
    if review:
        stat += f' · 待审 {review}'
    out.append(f'**进度**：{stat}')
    out.append('')

    # 按主线分组，未挂主线的归「杂项」排最后
    order, groups = [], {}
    for t in rows:
        k = (t.get('track') or '').strip()
        if k not in groups:
            groups[k] = []
            order.append(k)
        groups[k].append(t)
    order.sort(key=lambda k: (k == '', k))

    for k in order:
        out.append(f'## ⌗ {k or "杂项"}')
        out.append('')
        for t in groups[k]:
            out.extend(render_task(t))
    if plan.get('summary'):
        s = plan['summary']
        out.append('## 收工总结')
        out.append('')
        if s.get('createdAt'):
            out.append(f'*{s["createdAt"]}*')
            out.append('')
        if s.get('stats'):
            out.append(f'**{s["stats"]}**')
            out.append('')
        if s.get('text'):
            out.append(s['text'])
            out.append('')
        carried = s.get('carried') or []
        if carried:
            out.append('**遗留到明天**：')
            for c in carried:
                out.append(f'- {c.get("title", "")}')
            out.append('')
    dels = plan.get('deletions') or []
    if dels:
        out.append('## 删除记录')
        out.append('')
        for d in dels:
            out.append(f'- {d.get("at", "")} · {d.get("kind", "")}「{d.get("title", "")}」：{d.get("detail", "")}')
        out.append('')

    out.append('---')
    out.append(f'*导出时间 {datetime.now().strftime("%Y-%m-%d %H:%M")} · 由今日工作台生成*')
    out.append('')
    return '\n'.join(out)


def render_task(t):
    out = []
    head = f'### {t.get("title", "")}'
    meta = [STATUS_ZH.get(t.get('status'), t.get('status', ''))]
    if t.get('priority'):
        meta.append(PRIORITY_ZH.get(t['priority'], t['priority']))
    if t.get('estimate'):
        meta.append(f'预估 {t["estimate"]}')
    out.append(head)
    out.append('')
    out.append('`' + ' · '.join(meta) + '`')
    out.append('')
    if t.get('why'):
        out.append(f'- **为什么**：{t["why"]}')
    if t.get('description'):
        out.append(f'- **描述**：{t["description"]}')
    if t.get('dependsOn'):
        out.append(f'- **依赖**：{", ".join(t["dependsOn"])}')
    out.append('')

    pts = t.get('points') or []
    if pts:
        out.append('**执行点**')
        out.append('')
        for i, p in enumerate(pts, 1):
            line = f'{i}. {p.get("text", "")}'
            extra = []
            if p.get('status'):
                extra.append(STATUS_ZH.get(p['status'], p['status']))
            if p.get('feasibility'):
                extra.append(FEAS_ZH.get(p['feasibility'], p['feasibility']))
            if extra:
                line += '（' + ' · '.join(extra) + '）'
            out.append(line)
            if p.get('achieves'):
                out.append(f'   - 达成：{p["achieves"]}')
            if p.get('doneWhen'):
                out.append(f'   - 完成标准：{p["doneWhen"]}')
        out.append('')

    notes = t.get('notes') or []
    if notes:
        out.append('**协作记录**')
        out.append('')
        kids = {}
        for n in notes:
            kids.setdefault(n.get('parentId') or '', []).append(n)
        lines = []

        def walk(parent, depth):
            for n in kids.get(parent, []):
                who = '我' if n.get('by') == 'user' else 'agent'
                tag = n.get('kind') or ''
                title = n.get('title') or ''
                body = ' '.join((n.get('text') or '').split())
                head_txt = f'{"  " * depth}- {n.get("at", "")} · {who} · {tag}'
                if title:
                    head_txt += f'「{title}」'
                if n.get('pointId'):
                    head_txt += f' · {n["pointId"]}'
                lines.append(head_txt + f'：{body}')
                walk(n.get('id'), depth + 1)

        walk('', 0)
        out.extend(lines)
        out.append('')

    changes = t.get('changes') or []
    if changes:
        out.append('**变动**')
        out.append('')
        for c in changes:
            out.append(f'- {c.get("at", "")} {c.get("from", "—")} → {c.get("to", "—")}'
                       + (f'（{c["reason"]}）' if c.get('reason') else ''))
        out.append('')
    return out


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    date = args[0] if args else datetime.now().strftime('%Y-%m-%d')
    plan, tasks = load(date)
    md = render(date, plan, tasks)
    if len(args) > 1:
        path = args[1]
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, 'w', encoding='utf-8') as f:
            f.write(md)
        print(f'已写出 {path}（{len(md)} 字）')
    else:
        print(md)


if __name__ == '__main__':
    main()

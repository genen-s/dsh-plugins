#!/usr/bin/env python3
"""用法: fold_gate.py --spec chain.json --ledger 台账.md [选项]

发件闸门：把「折叠五问」做成可判定硬门——未过＝禁止发件（对外发送）。

必填:
  --spec <chain.json>    折叠链 spec（与 replay_chain.py 同一份）
  --ledger <台账.md>     折叠台账（须含「<label> 折叠」行）
选项:
  --archive <路径>       旧链存档（须存在、非空）                    [Q4]
  --attest-q5            声明：对外件只含新账（无中间层）             [Q5]
  --external <文件>      对外件（可重复；相对 spec.cwd；须为末态登记件且 sha16 一致）[Q5 加强]
  --skip-rerun           跳过重放（默认重跑 replay_chain 复核全绿）   [Q2]
  --force-yes            层 <2 也强制要求折叠（默认层<2＝不触发、放行）
  --append-ledger <file> 全过时把「发件闸门」行追加进台账（先备份）
  --report <file.json>   JSON 证据落盘
五问: Q1 触发（层>=2）｜Q2 replay 全绿｜Q3 台账已折叠行｜Q4 存档在位｜Q5 对外核对
退出码: 0＝允许发件（含不触发）；1＝禁止发件；2＝环境/spec 错误
"""
import hashlib, json, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPLAY = os.path.join(HERE, "replay_chain.py")
PY = (sys.executable if (sys.executable and os.path.exists(sys.executable)) else None) or shutil.which("python3") or "python3"


def sha16(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()[:16]


def main():
    argv = sys.argv[1:]

    def argval(name):
        if name in argv and argv.index(name) + 1 < len(argv):
            return argv[argv.index(name) + 1]
        return None

    def arglist(name):
        out = []
        for i, a in enumerate(argv):
            if a == name and i + 1 < len(argv):
                out.append(argv[i + 1])
        return out

    spec = argval("--spec")
    ledger = argval("--ledger")
    archive = argval("--archive")
    attest = "--attest-q5" in argv
    externals = arglist("--external")
    skip = "--skip-rerun" in argv
    force = "--force-yes" in argv
    append_to = argval("--append-ledger")
    report = argval("--report")
    if not spec or not ledger:
        print(__doc__)
        return 2
    try:
        cfg = json.load(open(spec, encoding="utf-8"))
    except Exception as e:
        print("spec 读取失败: " + str(e))
        return 2
    cwd = cfg.get("cwd") or os.getcwd()
    label = cfg.get("label") or os.path.splitext(os.path.basename(spec))[0]
    layers = cfg.get("layers", [])
    finals = cfg.get("final_files", {})
    checks = {}
    fails = []

    # Q1 触发
    if len(layers) >= 2 or force:
        checks["Q1"] = ["pass", "层 " + str(len(layers)) + ("，--force-yes" if force else "")]
        print("Q1 OK 触发（层 " + str(len(layers)) + "）")
    else:
        checks["Q1"] = ["na", "层 " + str(len(layers)) + " < 2"]
        print("Q1 -- 不触发（层 " + str(len(layers)) + " < 2）→ 折叠不适用")
        print("PASS 发件闸门：允许发件（不适用：无修复链）")
        if report:
            json.dump({"label": label, "gate": "na", "checks": checks, "ts": time.strftime("%F %T")},
                      open(report, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
            print("证据已落 " + report)
        return 0

    # Q2 重放全绿
    if skip:
        checks["Q2"] = ["skip", "--skip-rerun"]
        print("Q2 -- 跳过重放（--skip-rerun）")
    else:
        try:
            r = subprocess.run([PY, REPLAY, "--spec", os.path.abspath(spec)],
                               capture_output=True, text=True)
            out = ((r.stdout or "") + (r.stderr or "")).strip()
            tail = " | ".join(out.splitlines()[-2:]) if out else ""
            if r.returncode == 0:
                checks["Q2"] = ["pass", tail]
                print("Q2 OK replay 全绿：" + tail)
            else:
                checks["Q2"] = ["fail", tail]
                fails.append("Q2 重放未过")
                print("Q2 NG replay 未过（exit " + str(r.returncode) + "）：" + tail)
        except Exception as ex:
            checks["Q2"] = ["fail", "exec: " + str(ex)]
            fails.append("Q2 重放执行失败")
            print("Q2 NG replay 执行失败：" + str(ex))

    # Q3 台账已折叠
    line = None
    if os.path.exists(ledger):
        for l in open(ledger, encoding="utf-8"):
            if label in l and "折叠" in l:
                line = l.strip()
                break
    if line:
        checks["Q3"] = ["pass", line[:200]]
        print("Q3 OK 台账已折叠行：" + line[:150])
    else:
        checks["Q3"] = ["fail", "no line for " + label]
        fails.append("Q3 台账无折叠行")
        print("Q3 NG 台账无「" + label + " 折叠」行（先跑 replay --freeze --append-ledger）")

    # Q4 存档在位
    if not archive:
        checks["Q4"] = ["fail", "缺 --archive"]
        fails.append("Q4 未提供存档")
        print("Q4 NG 未提供 --archive（旧链存档）")
    elif not os.path.exists(archive):
        checks["Q4"] = ["fail", archive]
        fails.append("Q4 存档不存在")
        print("Q4 NG 存档不存在：" + archive)
    else:
        nonempty = (not os.path.isdir(archive)) or bool(os.listdir(archive))
        if nonempty:
            checks["Q4"] = ["pass", archive]
            print("Q4 OK 存档在位：" + archive)
        else:
            checks["Q4"] = ["fail", archive + " empty"]
            fails.append("Q4 存档为空")
            print("Q4 NG 存档为空目录：" + archive)

    # Q5 对外核对
    ok5 = True
    det = []
    ext_rec = {}
    if not attest:
        ok5 = False
        det.append("缺 --attest-q5 声明")
    if externals:
        norm = {}
        for p, h in finals.items():
            ap = p if os.path.isabs(p) else os.path.join(cwd, p)
            norm[os.path.normpath(ap)] = h
        for e in externals:
            ap = e if os.path.isabs(e) else os.path.join(cwd, e)
            ap = os.path.normpath(ap)
            if ap not in norm:
                ok5 = False
                det.append("未在 spec 末态登记: " + e)
            else:
                got = sha16(ap) if os.path.exists(ap) else "MISSING"
                if got != norm[ap]:
                    ok5 = False
                    det.append("sha16 不符: " + e + " " + got + " != " + norm[ap])
                else:
                    ext_rec[e] = got
    if ok5:
        checks["Q5"] = ["pass", ("; ".join(det) or "attest") + ("; 核对 " + str(len(ext_rec)) + " 件" if externals else "")]
        print("Q5 OK 对外件＝末态" + ("（核对 " + str(len(ext_rec)) + " 件）" if externals else "（声明）"))
    else:
        checks["Q5"] = ["fail", "; ".join(det)]
        fails.append("Q5 对外核对未过")
        print("Q5 NG " + "；".join(det))

    # 判定
    if fails:
        print("BLOCK 发件闸门：禁止发件（未过：" + "；".join(fails) + "）")
        code = 1
    else:
        score = sum(1 for v in checks.values() if v[0] == "pass")
        print("ALLOW 发件闸门：允许发件（" + str(score) + "/5" + ("，含 --skip-rerun" if skip else "") + "）")
        code = 0
        if append_to:
            cmd = ("python3 " + os.path.abspath(__file__) + " --spec " + os.path.abspath(spec) +
                   " --ledger " + os.path.abspath(ledger) + " --archive " + str(archive))
            gl = ("| " + label + " 发件闸门（折叠五问） | " + str(score) + "/5 | pass（Q2 replay 全绿＋Q3 台账已折叠＋Q4 存档在＋Q5 对外核对） | " +
                  time.strftime("%Y-%m-%d") + " | " + cmd + " |")
            if os.path.exists(append_to):
                shutil.copy2(append_to, append_to + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))
            with open(append_to, "a", encoding="utf-8") as f:
                f.write("\n" + gl + "\n")
            checks["gate_line"] = gl
            print("闸门行已追加 " + append_to)
    if report:
        json.dump({"label": label, "gate": "pass" if code == 0 else "fail", "checks": checks,
                   "ts": time.strftime("%F %T")},
                  open(report, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        print("证据已落 " + report)
    return code


if __name__ == "__main__":
    sys.exit(main())

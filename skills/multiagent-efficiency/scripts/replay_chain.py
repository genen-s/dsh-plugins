#!/usr/bin/env python3
"""用法: replay_chain.py --spec chain.json [--freeze] [--append-ledger <台账.md>]
spec: {"label": "r56-fold",
       "cwd": "<可选：命令与相对路径的基准目录>",
       "layers": [{"name": "E1b", "cmd": "python3 .../edit_e1b.py --verify",
                   "expect_exit": 0, "files": {"<路径>": "<sha16>"}}],
       "final_files": {"<路径>": "<sha16>"}}
语义: 逐层执行 cmd（退出码须 = expect_exit）→ 校验该层 files 的 sha16（sha256 前 16）→ 末态对账 final_files。
      --freeze 全绿后打印「折叠」台账行；--append-ledger <file> 追加该行（先备份 .bak-<ts>）。
退出码: 0=全绿；1=断言失败；2=spec/环境错误。"""
import hashlib, json, os, shutil, subprocess, sys, time

def sha16(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()[:16]

def main():
    argv = sys.argv[1:]
    def argval(name):
        if name in argv and argv.index(name) + 1 < len(argv):
            return argv[argv.index(name) + 1]
        return None
    spec = argval("--spec")
    freeze = "--freeze" in argv
    ledger = argval("--append-ledger")
    if not spec:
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
    bad = []
    asserts = 0
    for i, ly in enumerate(layers, 1):
        name = ly.get("name", "L" + str(i))
        try:
            r = subprocess.run(ly["cmd"], shell=True, cwd=cwd, capture_output=True, text=True)
        except Exception as e:
            bad.append("[" + name + "] cmd 异常: " + str(e))
            break
        want = ly.get("expect_exit", 0)
        if r.returncode != want:
            bad.append("[" + name + "] cmd exit=" + str(r.returncode) + "（期望 " + str(want) + "）: " + ((r.stdout or "") + (r.stderr or ""))[-300:])
            break
        for p, h in (ly.get("files") or {}).items():
            fp = p if os.path.isabs(p) else os.path.join(cwd, p)
            asserts += 1
            if not os.path.exists(fp):
                bad.append("[" + name + "] 缺 " + p)
            elif sha16(fp) != h:
                bad.append("[" + name + "] sha16 不符 " + p + ": " + sha16(fp) + " != " + h)
        print("· " + name + ": exit=" + str(r.returncode) + " OK")
    finals = []
    for p, h in (cfg.get("final_files") or {}).items():
        fp = p if os.path.isabs(p) else os.path.join(cwd, p)
        asserts += 1
        got = sha16(fp) if os.path.exists(fp) else "MISSING"
        finals.append(got)
        if got != h:
            bad.append("[末态] sha16 不符 " + p + ": " + got + " != " + h)
    if bad:
        print("FAIL:")
        print("\n".join(bad))
        return 1
    print("全绿: " + label + "｜层 " + str(len(layers)) + "｜断言 " + str(asserts) + "/" + str(asserts))
    if freeze:
        shas = "＋".join(finals)
        cmd = "python3 " + os.path.abspath(__file__) + " --spec " + os.path.abspath(spec)
        line = "| " + label + " 折叠（链式重生成） | " + shas + " | pass（replay 全绿：层 " + str(len(layers)) + "、断言 " + str(asserts) + "/" + str(asserts) + "） | " + time.strftime("%Y-%m-%d") + " | `" + cmd + "` |"
        print("折叠台账行:")
        print(line)
        if ledger:
            if os.path.exists(ledger):
                shutil.copy2(ledger, ledger + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))
            with open(ledger, "a", encoding="utf-8") as f:
                f.write("\n" + line + "\n")
            print("已追加 " + ledger)
    return 0

if __name__ == "__main__":
    sys.exit(main())

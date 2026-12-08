#!/bin/bash
# 批量渲染 Graphviz 图源。
#   render.sh                渲染 ./src/*.dot → ./*.png
#   render.sh DIR OUTDIR      渲染 DIR/*.dot  → OUTDIR/*.png
#   render.sh -f file.dot out.png   单张
# 默认 dpi=140（配 node fontsize 11.5，在 A4 正文宽度下约 8pt）。
set -u

DPI="${DPI:-140}"

single() {
  local d="$1" out="$2"
  [ -f "$d" ] || { echo "no such file: $d" >&2; return 1; }
  # 中文缺 fontname 会在渲染时报警告，先扫一遍
  if ! grep -q "fontname" "$d"; then
    echo "warn: $d 没有 fontname，中文会变方框" >&2
  fi
  dot -Tpng -Gdpi="$DPI" "$d" -o "$out" || { echo "fail: $d" >&2; return 1; }
  # 回显尺寸，方便判断要不要调 rankdir / dpi
  local wh
  wh=$(python3 - "$out" <<'PY' 2>/dev/null
import sys
try:
    from PIL import Image
    print("%dx%d" % Image.open(sys.argv[1]).size)
except Exception:
    print("-")
PY
)
  echo "ok  $out  $wh"
}

if [ "${1:-}" = "-f" ]; then
  single "${2:?usage: render.sh -f in.dot out.png}" "${3:?}"
  exit $?
fi

SRC="${1:-src}"
OUT="${2:-.}"
mkdir -p "$OUT"
fail=0
shopt -s nullglob
for d in "$SRC"/*.dot; do
  b=$(basename "$d" .dot)
  single "$d" "$OUT/$b.png" || fail=$((fail+1))
done
[ $fail -eq 0 ] && echo "all done" || { echo "$fail failed" >&2; exit 1; }

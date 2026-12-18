#!/bin/sh
# >>> harness >>> bộ khung tự quản phần này, đừng sửa tay
if [ -f harness.json ] || [ -f harness/check.mjs ]; then
  harness_code=0
  node harness/check.mjs --fast --staged || harness_code=$?
  if [ "$harness_code" -eq 3 ]; then
    echo "pre-commit: CHƯA KIỂM đủ (thiếu công cụ, xem ở trên). Cho qua; CI sẽ kiểm phần còn lại." >&2
  elif [ "$harness_code" -ne 0 ]; then
    echo "pre-commit: chưa commit được (mã $harness_code). Sửa lỗi ở trên rồi commit lại." >&2
    exit "$harness_code"
  fi
else
  echo "pre-commit: nhánh này chưa có bộ khung nên không kiểm." >&2
fi
# <<< harness <<<

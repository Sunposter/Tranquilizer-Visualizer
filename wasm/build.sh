#!/bin/sh
# Builds sim.wasm from sim.c (needs clang with the wasm32 target and wasm-ld; no other tools).
set -e
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -nostdlib -mnontrapping-fptoint -mbulk-memory -fno-builtin \
  -Wall -Wno-unused-function \
  -Wl,--no-entry -Wl,--strip-all -Wl,--allow-undefined-file=imports.txt \
  -o sim.wasm sim.c
echo "built sim.wasm ($(wc -c < sim.wasm) bytes)"

#!/usr/bin/env bash
# Rebuilds both committed WASM packages with the pinned toolchain and fails if
# the result differs from what is committed, so a Rust change cannot ship
# without its rebuilt WASM (or with WASM built from other source).
set -euo pipefail

cd "$(dirname "$0")/../.."
outputs=(packages/approach-viz-core-wasm packages/approach-viz-server-wasm public/approach_viz_core_bg.wasm)

if [[ -n "$(git status --porcelain -- "${outputs[@]}")" ]]; then
  echo "error: ${outputs[*]} already have uncommitted changes; commit or discard them first" >&2
  exit 1
fi

scripts/wasm/build.sh core
scripts/wasm/build.sh server

changes="$(git status --porcelain -- "${outputs[@]}")"
if [[ -n "$changes" ]]; then
  echo "error: the committed WASM does not match a rebuild of the Rust source:" >&2
  echo "$changes" >&2
  echo "Rebuild with 'npm run build:wasm && npm run build:wasm:server' (toolchain in scripts/wasm/toolchain.env) and commit the result." >&2
  exit 1
fi
echo "Committed WASM matches the Rust source."

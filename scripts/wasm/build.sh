#!/usr/bin/env bash
# Builds a committed WASM package reproducibly: pinned rustc, wasm-pack and
# binaryen, with machine-specific source paths remapped out of panic strings.
#   scripts/wasm/build.sh core     -> packages/approach-viz-core-wasm/ + public/approach_viz_core_bg.wasm
#   scripts/wasm/build.sh server   -> packages/approach-viz-server-wasm/
set -euo pipefail

cd "$(dirname "$0")/../.."
# shellcheck source=toolchain.env
source scripts/wasm/toolchain.env
export PATH="$HOME/.cargo/bin:$PATH"

fail() {
  echo "error: $*" >&2
  exit 1
}

target="${1:-}"
[[ "$target" == core || "$target" == server ]] || fail "usage: $0 core|server"

export RUSTUP_TOOLCHAIN="$WASM_RUST_TOOLCHAIN"
rustc_version="$(rustc --version 2>/dev/null)" ||
  fail "Rust $WASM_RUST_TOOLCHAIN is not installed; run: rustup toolchain install $WASM_RUST_TOOLCHAIN --target wasm32-unknown-unknown"
[[ "$rustc_version" == "rustc $WASM_RUST_TOOLCHAIN "* ]] ||
  fail "expected rustc $WASM_RUST_TOOLCHAIN, got: $rustc_version"
rustup target list --installed | grep -qx wasm32-unknown-unknown ||
  fail "run: rustup target add wasm32-unknown-unknown --toolchain $WASM_RUST_TOOLCHAIN"

wasm_pack_version="$(wasm-pack --version 2>/dev/null)" ||
  fail "wasm-pack is not installed; run: cargo install wasm-pack --locked --version $WASM_PACK_VERSION"
[[ "$wasm_pack_version" == "wasm-pack $WASM_PACK_VERSION" ]] ||
  fail "expected wasm-pack $WASM_PACK_VERSION, got: $wasm_pack_version (cargo install wasm-pack --locked --version $WASM_PACK_VERSION)"

locked_bindgen="$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')"
[[ "$locked_bindgen" == "$WASM_BINDGEN_VERSION" ]] ||
  fail "Cargo.lock has wasm-bindgen $locked_bindgen but toolchain.env pins $WASM_BINDGEN_VERSION"
# wasm-pack falls back to `cargo install wasm-bindgen-cli` when its download
# fails, and a source build embeds different producers metadata than the
# release binary. Fetch the release binary into .tmp/ and put it first on PATH,
# so neither a cargo-installed CLI nor wasm-pack's own fallback is used.
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) bindgen_target=x86_64-unknown-linux-musl ;;
  Linux-aarch64) bindgen_target=aarch64-unknown-linux-gnu ;;
  Darwin-arm64) bindgen_target=aarch64-apple-darwin ;;
  Darwin-x86_64) bindgen_target=x86_64-apple-darwin ;;
  *) fail "no prebuilt wasm-bindgen release for $(uname -s)-$(uname -m)" ;;
esac
bindgen_dir="$PWD/.tmp/wasm-tools/wasm-bindgen-$WASM_BINDGEN_VERSION-$bindgen_target"
if [[ ! -x "$bindgen_dir/wasm-bindgen" ]]; then
  bindgen_url="https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$WASM_BINDGEN_VERSION/wasm-bindgen-$WASM_BINDGEN_VERSION-$bindgen_target.tar.gz"
  mkdir -p "$bindgen_dir.partial"
  curl -fsSL --retry 4 --retry-all-errors "$bindgen_url" | tar -xz -C "$bindgen_dir.partial" --strip-components=1 ||
    fail "could not download $bindgen_url"
  rm -rf "$bindgen_dir"
  mv "$bindgen_dir.partial" "$bindgen_dir"
fi
export PATH="$bindgen_dir:$PATH"
[[ "$(wasm-bindgen --version)" == "wasm-bindgen $WASM_BINDGEN_VERSION" ]] ||
  fail "$bindgen_dir/wasm-bindgen is not version $WASM_BINDGEN_VERSION"

# wasm-pack uses any wasm-opt on PATH before downloading its own.
if wasm_opt="$(command -v wasm-opt)"; then
  wasm_opt_version="$("$wasm_opt" --version)"
  [[ "$wasm_opt_version" == "wasm-opt version $WASM_BINARYEN_VERSION "* ]] ||
    fail "$wasm_opt is '$wasm_opt_version'; expected binaryen version_$WASM_BINARYEN_VERSION (remove it from PATH and wasm-pack downloads that release)"
fi

# Panic locations embed dependency paths; map the cargo home to a fixed prefix
# so builds from different machines and users produce identical bytes.
cargo_home="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="--remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$PWD=/approach-viz"

if [[ "$target" == core ]]; then
  wasm-pack build crates/approach-viz-core --target web \
    --out-dir ../../packages/approach-viz-core-wasm -- --features wasm
  cp packages/approach-viz-core-wasm/approach_viz_core_bg.wasm public/approach_viz_core_bg.wasm
else
  CARGO_PROFILE_RELEASE_DEBUG=0 wasm-pack build crates/approach-viz-server-wasm --target web \
    --no-pack --out-dir ../../packages/approach-viz-server-wasm
  rm -f packages/approach-viz-server-wasm/.gitignore
fi

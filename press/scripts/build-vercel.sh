#!/usr/bin/env bash
set -euo pipefail

if ! command -v rustup >/dev/null; then
	curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal
	source "$HOME/.cargo/env"
fi

rustup target add wasm32-unknown-unknown
if ! command -v wasm-pack >/dev/null; then
	cargo install wasm-pack --locked
fi

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
npm run build:wasm
npm run build:wasm:math
npm run build:wasm:csg
npm --prefix press run build

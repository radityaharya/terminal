#!/bin/sh
# Builds the Rust core for Android and writes its Kotlin bindings. Needs cargo-ndk and ANDROID_NDK_HOME.
set -eu
cd "$(dirname "$0")/core"
# ABI=x86_64 builds for an emulator on a PC.
abi=${ABI:-arm64-v8a}
case $abi in arm64-v8a) target=aarch64-linux-android ;; x86_64) target=x86_64-linux-android ;; *) echo "error: unknown ABI $abi"; exit 1 ;; esac
rm -rf ../app/src/main/jniLibs
cargo ndk -t "$abi" -P 29 -o ../app/src/main/jniLibs build --release
rm -rf ../app/src/main/uniffi
cargo run --release --bin uniffi-bindgen -- generate --library target/$target/release/libterminal_core.so --language kotlin --no-format --out-dir ../app/src/main/uniffi

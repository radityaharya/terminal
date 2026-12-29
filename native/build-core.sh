#!/bin/sh
# Builds the Rust core for Android and writes its Kotlin bindings. Needs cargo-ndk and ANDROID_NDK_HOME.
set -eu
cd "$(dirname "$0")/core"
cargo ndk -t arm64-v8a -P 29 -o ../app/src/main/jniLibs build --release
rm -rf ../app/src/main/uniffi
cargo run --release --bin uniffi-bindgen -- generate --library target/aarch64-linux-android/release/libterminal_core.so --language kotlin --no-format --out-dir ../app/src/main/uniffi

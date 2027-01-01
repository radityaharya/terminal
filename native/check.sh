#!/bin/sh
# Compiles the app, checks its style and prints only what is wrong. With `test`, runs the screen tests too.
cd "$(dirname "$0")"
mkdir -p build
tasks="ktlintFormat compileDebugKotlin"
if [ "$1" = test ]; then
    # The tests use the core built for this computer.
    cargo build --quiet --locked --manifest-path core/Cargo.toml 2> build/core.log || { grep -A8 "^error" build/core.log; exit 1; }
    tasks="$tasks testDebugUnitTest"
fi
./gradlew --no-daemon --continue $tasks > build/check.log 2>&1
code=$?
grep -E "^e:|\.kt:[0-9]+:[0-9]+ .*corrected| FAILED$|What went wrong|Exception|AssertionError" build/check.log | sort -u | head -60
echo "exit $code"
exit $code

#!/bin/sh
# Builds the app and prints only what is wrong. BUILD=debug makes a build that can be debugged, and is slow.
cd "$(dirname "$0")"
mkdir -p build
./build-core.sh > build/core.log 2>&1 || { grep -A8 "^error" build/core.log; exit 1; }
task=assembleRelease
[ "$BUILD" = debug ] && task=assembleDebug
./gradlew --no-daemon $task > build/app.log 2>&1
code=$?
grep -E "^e:|What went wrong|AAR|requires|^ +[0-9]+\." -A2 build/app.log | head -60
echo "exit $code"
exit $code

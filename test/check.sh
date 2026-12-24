#!/bin/sh
# Every check of this repo; .githooks/pre-commit runs it.
set -e
cd "$(dirname "$0")/.."
node test/streams.test.js
node test/feed.test.js
sh test/release.test.sh

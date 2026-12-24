#!/bin/sh
# Run: sh test/release.test.sh — tools/release.sh against a local remote and stub gh and curl.
set -e
# Set inside a hook; they would point git at the real repo.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)
src=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export T="$t" RELEASE_RETRY_DELAY=0 PATH="$t/bin:$PATH"
fail() { echo "release.test: $*" >&2; cat "$t/out" >&2; exit 1; }

mkdir "$t/bin" "$t/w"
cat > "$t/bin/gh" <<'S'
#!/bin/sh
echo "gh $1 $2" >> "$T/log"
case "$1 $2" in
"pr view") echo "7 OPEN $(git rev-parse HEAD) main ${PR_STATE:-CLEAN}" ;;
"release view") cat "$T/state" 2>/dev/null || exit 1 ;;
"release create")
    git push -q origin "HEAD:refs/tags/$3"
    [ -z "$BAD_CREATE" ] || exit 1
    cp "$4" "$T/asset.zip"; echo "false false true" > "$T/state" ;;
"release upload") cp "$4" "$T/asset.zip" ;;
"release edit") echo "false false true" > "$T/state" ;;
esac
S
cat > "$t/bin/curl" <<'S'
#!/bin/sh
[ -z "$BAD_DOWNLOAD" ] || exit 22
while [ "$1" != -o ]; do shift; done
cp "$T/asset.zip" "$2"
S
chmod +x "$t/bin/gh" "$t/bin/curl"

git init -q --bare "$t/o.git"
cd "$t/w"
git init -q -b main
cp -R "$src/plugin.json" "$src/logo.png" "$src/index.js" "$src/views" "$src/tools" .
mkdir test; echo 'exit 0' > test/check.sh
git add -A; git commit -qm base
git remote add origin "$t/o.git"; git push -q origin main
echo notes > "$t/notes"
release() { : > "$t/log"; sh tools/release.sh "$t/notes" > "$t/out" 2>&1; }

release && fail "ran on main"
git checkout -qb rel; git commit -q --allow-empty -m rel
PR_STATE=DIRTY release && fail "released an unmergeable PR"
grep -q 'release create' "$t/log" && fail "created a release for an unmergeable PR"
BAD_CREATE=1 release && fail "went on after a failed publication"
BAD_DOWNLOAD=1 release && fail "accepted a bad download"
grep -q 'release create' "$t/log" || fail "a tag without a release was taken for a release"
grep -q 'pr merge' "$t/log" && fail "merged after a bad download"
release || fail "second run failed"
grep -q 'release create' "$t/log" && fail "created the release twice"
grep -q 'pr merge' "$t/log" || fail "did not merge"
echo "true false false" > "$t/state"; rm "$t/asset.zip"
release || fail "did not finish a draft"
grep -q 'release upload' "$t/log" || fail "draft archive not uploaded"
grep -q 'release edit' "$t/log" || fail "draft not published"
git commit -q --allow-empty -m next
release && fail "reused a version"
grep -q 'pr merge' "$t/log" && fail "merged a reused version"
echo ok

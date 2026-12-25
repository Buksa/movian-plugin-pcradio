#!/bin/sh
# Release the version in plugin.json from an open PR's branch: tools/release.sh <notes-file>
# Publishes the GitHub release, checks the download, then merges the PR.
# The merge publishes repo.json, so it comes last. Safe to run again after a failure.
set -e
die() { echo "release: $*" >&2; exit 1; }
[ -s "$1" ] || die "usage: tools/release.sh <notes-file>"
notes=$(realpath "$1")
cd "$(dirname "$0")/.."
repo=Buksa/movian-plugin-pcradio
zip=movian-plugin-pcradio.zip
[ -z "$(git status --porcelain)" ] || die "uncommitted changes"
sh test/check.sh
version=$(node -p "require('./plugin.json').version")
tag="v$version"
branch=$(git symbolic-ref --short HEAD)
head=$(git rev-parse HEAD)
[ "$branch" != main ] || die "run it on the release branch, not on main"
git fetch -q --tags origin
git merge-base --is-ancestor origin/main HEAD || die "origin/main has commits that $branch lacks"
pr=$(gh pr view "$branch" -R "$repo" --json number,state,headRefOid,baseRefName,mergeStateStatus \
    -q '[.number, .state, .headRefOid, .baseRefName, .mergeStateStatus] | join(" ")')
number=${pr%% *}
[ "${pr#* }" = "OPEN $head main CLEAN" ] || die "need an open, mergeable PR to main at $head, got: $pr"

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git archive --format=zip -o "$tmp/$zip" HEAD plugin.json logo.png index.js views
tagged=$(git rev-parse -q --verify "refs/tags/$tag^{commit}" || true)
[ -z "$tagged" ] || [ "$tagged" = "$head" ] ||
    die "$tag exists on another commit; bump version in plugin.json and repo.json"
# gh creates a draft, uploads and publishes in separate calls, so a failed run can stop between them.
state=$(gh release view "$tag" -R "$repo" --json isDraft,isPrerelease,assets \
    -q "\"\(.isDraft) \(.isPrerelease) \(any(.assets[]; .name == \"$zip\"))\"" 2>/dev/null || true)
case "$state" in
"false false true") ;;
"") gh release create "$tag" "$tmp/$zip" -R "$repo" --target "$head" --latest \
        --title "pcradio $version for Movian" --notes-file "$notes" ;;
*)  gh release upload "$tag" "$tmp/$zip" -R "$repo" --clobber
    gh release edit "$tag" -R "$repo" --target "$head" --draft=false --prerelease=false --latest ;;
esac

url="https://github.com/$repo/releases/latest/download/$zip"
# GitHub moved the latest link about 90 s after publishing a release, so wait up to 5 minutes.
n=0
until curl -fsL -m 20 -o "$tmp/got.zip" "$url" && cmp -s "$tmp/got.zip" "$tmp/$zip"; do
    n=$((n + 1))
    [ $n -lt 60 ] || die "$url does not serve this build; PR #$number is not merged"
    sleep "${RELEASE_RETRY_DELAY:-5}"
done
# A merge commit keeps the tag on main; a squash would not.
gh pr merge "$number" -R "$repo" --merge --match-head-commit "$head"
echo "release: $tag, PR #$number merged"

#!/usr/bin/env bash
set -euo pipefail
ref=refs/remotes/origin/market-state
case "${1:-}" in
  restore)
    mkdir -p state
    remote=$(git ls-remote --heads origin refs/heads/market-state)
    if [[ -n "$remote" ]]; then
      git fetch --depth=1 origin "refs/heads/market-state:$ref"
      git show "$ref:market.sqlite.gz" | gzip -dc > state/restore.tmp
      test -s state/restore.tmp
      mv state/restore.tmp state/market.sqlite
    fi ;;
  save)
    test -s state/market.sqlite
    blob=$(gzip -nc state/market.sqlite | git hash-object -w --stdin)
    tree=$(printf '100644 blob %s\tmarket.sqlite.gz\n' "$blob" | git mktree)
    parents=()
    if git rev-parse --verify -q "$ref" >/dev/null; then
      if [[ $(git rev-parse "$ref^{tree}") == "$tree" ]]; then exit 0; fi
      parents=(-p "$ref")
    fi
    head=$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit-tree "$tree" "${parents[@]}" -m "Save market database $GITHUB_RUN_ID")
    git push origin "$head:refs/heads/market-state" ;;
  *) exit 2 ;;
esac

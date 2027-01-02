#!/usr/bin/env bash

set -euo pipefail

usage() {
  echo "usage: GITHUB_REPOSITORY=<owner/name> GITHUB_ENV=<file> seed-star-count.sh <local|remote>" >&2
  exit 2
}

[ "$#" -eq 1 ] || usage
[ -n "${GITHUB_REPOSITORY:-}" ] && [ -n "${GITHUB_ENV:-}" ] || usage

case "$1" in
  local | remote) target="--$1" ;;
  *) usage ;;
esac

cd "$(dirname "${BASH_SOURCE[0]}")/../apps/web"

binding="NEXT_INC_CACHE_KV"
key="github-star-count"

if count=$(gh api "repos/$GITHUB_REPOSITORY" --jq .stargazers_count) && [[ "$count" =~ ^[0-9]+$ ]]; then
  echo "STAR_COUNT=$count" >> "$GITHUB_ENV"
  stored=$(jq -nc --argjson count "$count" '{checkedAt: (now * 1000 | floor), count: $count}')
  bun run wrangler kv key put "$key" "$stored" --binding "$binding" "$target"
  echo "GitHub counts $count stars"
elif count=$(bun run wrangler kv key get "$key" --binding "$binding" "$target" | jq -er '.count | numbers'); then
  echo "STAR_COUNT=$count" >> "$GITHUB_ENV"
  echo "::warning::GitHub gave no star count, so this build keeps the last one, $count"
else
  echo "::warning::GitHub gave no star count and none is stored, so this build shows none"
fi

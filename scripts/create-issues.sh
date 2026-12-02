#!/usr/bin/env bash
# Creates the Wave issues described in docs/wave-issues.md on GitHub.
#
#   gh auth login                       # once
#   ./scripts/create-issues.sh          # creates labels and issues in the current repo
#   DRY_RUN=1 ./scripts/create-issues.sh  # prints what would be created
#   REPO=owner/name ./scripts/create-issues.sh
#
# Each issue in the markdown starts with "## [ID] Title" and has a "**Labels:** a, b" line.
# Issues whose title already exists (open or closed) are skipped, so re-running is safe.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="$ROOT/docs/wave-issues.md"
DRY_RUN="${DRY_RUN:-0}"
REPO_ARGS=()
[[ -n "${REPO:-}" ]] && REPO_ARGS=(--repo "$REPO")

if [[ "$DRY_RUN" != "1" ]]; then
  command -v gh >/dev/null || { echo "GitHub CLI (gh) not found: https://cli.github.com" >&2; exit 1; }
  gh auth status >/dev/null || { echo "Run 'gh auth login' first." >&2; exit 1; }
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Split the markdown into one file per issue: NN.title, NN.labels, NN.body
awk -v dir="$WORK" '
  /^## \[[A-Z][0-9]+\] / {
    n++
    file = sprintf("%s/%02d", dir, n)
    title = $0
    sub(/^## \[[A-Z][0-9]+\] /, "", title)
    print title > (file ".title")
    printf "" > (file ".body")
    next
  }
  n && /^\*\*Labels:\*\* / {
    labels = $0
    sub(/^\*\*Labels:\*\* /, "", labels)
    print labels > (file ".labels")
    next
  }
  n && /^---$/ { next }
  n { print >> (file ".body") }
' "$SOURCE"

ensure_label() {
  local name="$1" color="$2" description="$3"
  if [[ "$DRY_RUN" == "1" ]]; then return; fi
  gh label create "$name" --color "$color" --description "$description" --force "${REPO_ARGS[@]}" >/dev/null
}

ensure_label "wave" "5319e7" "Stellar Wave Program task"
ensure_label "wave:trivial" "c2e0c6" "Wave complexity: Trivial (100 pts)"
ensure_label "wave:medium" "fbca04" "Wave complexity: Medium (150 pts)"
ensure_label "wave:high" "d93f0b" "Wave complexity: High (200 pts)"
ensure_label "good first issue" "7057ff" "Good for newcomers"
for area in api web shared contracts ci; do
  ensure_label "area:$area" "0e8a16" "Touches $area"
done

existing=""
if [[ "$DRY_RUN" != "1" ]]; then
  existing="$(gh issue list --state all --limit 500 --json title --jq '.[].title' "${REPO_ARGS[@]}")"
fi

created=0
skipped=0
for title_file in "$WORK"/*.title; do
  base="${title_file%.title}"
  title="$(cat "$title_file")"
  labels="$(tr -d '\r' < "$base.labels" | sed 's/, */,/g')"
  footer=$'\n---\n_Contributors: comment to apply and wait to be assigned. See CONTRIBUTING.md._'
  printf '%s\n%s\n' "$(cat "$base.body")" "$footer" > "$base.final"

  if grep -Fxq "$title" <<<"$existing"; then
    echo "skip (exists): $title"
    skipped=$((skipped + 1))
    continue
  fi
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "would create: $title  [$labels]  ($(wc -l < "$base.final") lines)"
  else
    gh issue create --title "$title" --body-file "$base.final" --label "$labels" "${REPO_ARGS[@]}" >/dev/null
    echo "created: $title"
  fi
  created=$((created + 1))
done

echo "done: $created to create/created, $skipped skipped"

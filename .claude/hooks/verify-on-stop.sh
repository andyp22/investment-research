#!/bin/bash
hook_input=$(cat)

# Prevent an endless loop after the first block.
if echo "$hook_input" | grep -q '"stop_hook_active": *true'; then
  exit 0
fi

cd "$CLAUDE_PROJECT_DIR" || exit 0

changed_count=$(git status --porcelain -- src scripts | wc -l)
if [ "$changed_count" -eq 0 ]; then
  exit 0
fi

if ! verify_output=$(pnpm verify 2>&1); then
  echo "Typecheck or tests failed. Fix these errors:" >&2
  echo "$verify_output" | head -40 >&2
  exit 2
fi

exit 0
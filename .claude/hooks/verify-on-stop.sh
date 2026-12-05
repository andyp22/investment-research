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

if ! typecheck_output=$(pnpm tsc --noEmit 2>&1); then
  echo "Typecheck failed. Fix these errors:" >&2
  echo "$typecheck_output" | head -40 >&2
  exit 2
fi

if ! test_output=$(pnpm vitest run 2>&1); then
  echo "Tests failed. Fix these failures:" >&2
  echo "$test_output" | tail -40 >&2
  exit 2
fi

exit 0
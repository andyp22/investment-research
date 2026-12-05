---
name: end-of-session
description: Closes a work session. Updates the handoff, CHANGELOG, known issues, and decisions. Run when the owner says the session is finished.
disable-model-invocation: true
---

# End of session

Follow these steps in order.

1. Run `git log --oneline` since the last CHANGELOG date.
2. Run `git status` and list uncommitted work.
3. Ask the owner which results they saw and which you only reasoned about.
4. Mark unseen results [owner-reported].
5. Call the `doc-curator` agent with the summary from steps 1 to 4.
6. Check that `handoff.md` stays under 60 lines and `CLAUDE.md` under about 150.
7. Check that cross references point to sections that still exist.
8. Report any decision that needs the owner to confirm.
9. List the next three actions.

## Rules

- Never edit history entries.
- Never renumber known issues.
- Add a decision to `decisions.md` only after the owner confirms it.
- Put long output in `docs/investigation/`. Link the conclusion.

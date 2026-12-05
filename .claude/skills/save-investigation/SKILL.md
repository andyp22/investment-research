---
name: save-investigation
description: Saves the numbers and conclusion from a script run into docs/investigation/. Use after any exploration that supports a decision.
argument-hint: "[topic-slug]"
---

# Save an investigation

Topic: `$ARGUMENTS`

## Steps

1. Create `docs/investigation/TOPIC.md`. Use the slug as the file name.
2. Write the question the run answered.
3. Write the exact command, the as-of date, and the run date.
4. Write the key numbers in a short table.
5. Write the conclusion in three sentences or fewer.
6. List what the run did not test.
7. Tag each external fact: [verified], [inferred], [unchecked], or [owner-reported].
8. Link the file from the doc that uses the conclusion.

## Rules

- Do not paste raw output over about 40 lines. Save a summary.
- Do not edit an existing investigation. Create a dated follow-up.
- Keep the evidence separate from the decision. The decision belongs in `decisions.md`.

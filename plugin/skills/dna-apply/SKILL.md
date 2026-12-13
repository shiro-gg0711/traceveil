---
name: dna-apply
description: Write a Design DNA's tokens.css and .claude/rules/design.md into this project.
argument-hint: <dna-id> [outDir]
disable-model-invocation: true
---

Apply Design DNA: $ARGUMENTS (first word = DNA id, optional second = directory relative to the project root).

1. Call `apply_design_rules` with that `dnaId` (and `outDir` if given). It overwrites both files: if they
   already exist and came from another DNA, say so in your report.
2. Wire `tokens.css` into the app's global styles (import or `<link>`), following the project's existing setup.
3. Read the written `design.md` and summarize its hard rules and the Never list in a few lines.
4. Remind the user that `/design-dna-studio:dna-critique <url> <dna-id>` checks a page against it.

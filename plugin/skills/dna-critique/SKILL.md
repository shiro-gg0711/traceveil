---
name: dna-critique
description: Critique a page against a Design DNA and fix it in a loop until it passes.
argument-hint: <page-url> <dna-id>
disable-model-invocation: true
---

Critique and fix: $ARGUMENTS (first = page URL such as the local dev server, second = DNA id).

If the URL is a local dev server that is not running, start it in the background first.

Loop (max 6 runs):
1. Call `run_critic` with `targetUrl` and `dnaId`.
2. Open `images[]` with the Read tool: the side-by-side image first, then the crops of the violations.
3. Fix each violation with the token in its `fix` line (`var(--…)` only, no raw px/hex). Keep the diff minimal.
4. Run again. Stop when `exitCode` is 0, or when `delta.remaining` has not decreased for 3 runs.

Finish with: final verdict and score, fixed vs remaining counts, the remaining violations that need a design
decision, and the `reportMd` path.

---
name: dna-extract
description: Extract Design DNA from reference URLs and summarize the measured rules.
argument-hint: <url> [url ...]
disable-model-invocation: true
---

Extract Design DNA from: $ARGUMENTS

1. Call the `extract_dna` MCP tool with these URLs (no names unless the user gave them).
2. For each result, report the DNA id and the summary numbers: top palette colors with area ratios,
   body/h1 size and jump ratio, base spacing unit, measure, Anti-Slop rule count. Report failed URLs with their error.
3. If `.dna/` is not in `.gitignore`, suggest adding it.
4. Suggest next steps: `/design-dna-studio:dna-apply <id>`, or `blend_dna` when there are several DNAs.

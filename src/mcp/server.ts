// MCP server: registers the tool handlers from tools.ts. Transport is attached by main.ts (stdio).
import { McpServer } from '@modelcontextprotocol/server';
import {
  ApplyDesignRulesInput,
  applyDesignRules,
  BlendDnaInput,
  blendDna,
  ExtractDnaInput,
  extractDna,
  GetDesignRulesInput,
  getDesignRules,
  RunCriticInput,
  runCritic,
  type ToolEnv,
} from './tools.js';

const asResult = (out: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(out, null, 2) }],
  structuredContent: out,
});

export function createMcpServer(env: ToolEnv = {}, version = '0.1.0'): McpServer {
  const server = new McpServer({ name: 'design-dna-studio', version });

  server.registerTool(
    'extract_dna',
    {
      title: 'Extract Design DNA',
      description:
        'Measure public reference URLs with Playwright and write design-dna.json, tokens.css and design.md per URL. Returns file paths (relative to the studio root and absolute) and a numeric summary. Takes ~10-40 s per URL.',
      inputSchema: ExtractDnaInput,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (input) => asResult(await extractDna(input, env)),
  );

  server.registerTool(
    'get_design_rules',
    {
      title: 'Get design rules',
      description:
        'Return tokens.css and design.md (hard numeric rules, Anti-Slop never-list, critique loop protocol) for an extracted DNA or an Arena. Use before writing UI code.',
      inputSchema: GetDesignRulesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => asResult(await getDesignRules(input, env)),
  );

  server.registerTool(
    'apply_design_rules',
    {
      title: 'Apply design rules to this project',
      description:
        "Write a DNA's tokens.css and .claude/rules/design.md into the current project (outDir relative to the project root, default the root). Overwrites both files. Use once per project or after switching DNA.",
      inputSchema: ApplyDesignRulesInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (input) => asResult(await applyDesignRules(input, env)),
  );

  server.registerTool(
    'run_critic',
    {
      title: 'Run critic',
      description:
        'Critique a page against a DNA: deterministic DOM ruler checks (palette, type scale, spacing grid, radii, contrast, Anti-Slop) plus screenshots. Returns verdict, score, delta vs the previous run, top violations with token fixes, image paths to open, and the visual critique prompt.',
      inputSchema: RunCriticInput,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (input) => asResult(await runCritic(input, env)),
  );

  server.registerTool(
    'blend_dna',
    {
      title: 'Blend Design DNA',
      description:
        'Blend 2-3 extracted DNAs axis by axis (palette, typography, spacing, surface; optional accent) into a new DNA with tokens.css and design.md. WCAG contrast pairs (body text 4.5:1, accents 3:1, accent label 4.5:1) are auto-fixed by OKLCH lightness ("fix", default) or fail without writing ("strict"). The result is a normal DNA id for get_design_rules and run_critic.',
      inputSchema: BlendDnaInput,
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async (input) => asResult(await blendDna(input, env)),
  );

  return server;
}

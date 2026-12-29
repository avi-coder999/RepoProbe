import { isSensitiveFilename } from '../core/crawler.js';
import type { FileSummaryForPack, ScanReport } from '../core/types.js';
import { matchesAnyGlob } from '../utils/glob.js';
import { escapeXml, formatBytes } from '../utils/paths.js';

export interface PackOptions {
  format?: 'md' | 'xml';
  maxTokens?: number;
  includeTree?: boolean;
  includeGraph?: boolean;
  includeSignatures?: boolean;
  includeTests?: boolean;
  focusGlobs?: string[];
}

export interface PackResult {
  content: string;
  format: 'md' | 'xml';
  estimatedTokens: number;
  maxTokens: number;
  filesIncluded: number;
  filesTotal: number;
  truncated: boolean;
}

/** Conservative heuristic token estimate (~3.8 characters per token for code/signatures). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.8);
}

interface TreeNode {
  name: string;
  children: Map<string, TreeNode>;
  file?: FileSummaryForPack;
}

function buildCompactTree(files: FileSummaryForPack[], maxLines = 120): string {
  const root: TreeNode = { name: '', children: new Map() };
  for (const file of files) {
    const parts = file.relativePath.split('/');
    let node = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? '';
      let child = node.children.get(part);
      if (!child) {
        child = { name: part, children: new Map() };
        node.children.set(part, child);
      }
      node = child;
      if (i === parts.length - 1) node.file = file;
    }
  }

  const lines: string[] = [];
  let omitted = 0;

  function render(node: TreeNode, prefix: string): void {
    const entries = [...node.children.values()].sort((a, b) => {
      const aIsDir = a.children.size > 0;
      const bIsDir = b.children.size > 0;
      if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    entries.forEach((child, idx) => {
      if (lines.length >= maxLines) {
        omitted += 1;
        return;
      }
      const isLast = idx === entries.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      const nextPrefix = prefix + (isLast ? '    ' : '│   ');
      if (child.file && child.children.size === 0) {
        const badges: string[] = [`${child.file.lines}L`];
        if (child.file.isEntrypoint) badges.push('entry');
        if (child.file.fanIn >= 3) badges.push(`in:${child.file.fanIn}`);
        lines.push(`${prefix}${connector}${child.name} (${badges.join(', ')})`);
      } else {
        lines.push(`${prefix}${connector}${child.name}/`);
        render(child, nextPrefix);
      }
    });
  }

  render(root, '');
  if (omitted > 0) {
    lines.push(`... (${omitted} more entries omitted)`);
  }
  return lines.join('\n');
}

function rankFilesForContext(
  files: FileSummaryForPack[],
  focusGlobs: string[],
  includeTests: boolean,
): FileSummaryForPack[] {
  return [...files]
    .filter((f) => !isSensitiveFilename(f.relativePath) && (includeTests || !f.isTest))
    .sort((a, b) => {
      const aFocus = focusGlobs.length > 0 && matchesAnyGlob(a.relativePath, focusGlobs) ? 1 : 0;
      const bFocus = focusGlobs.length > 0 && matchesAnyGlob(b.relativePath, focusGlobs) ? 1 : 0;
      if (aFocus !== bFocus) return bFocus - aFocus;

      const scoreA =
        (a.isEntrypoint ? 40 : 0) +
        a.fanIn * 10 +
        a.exports.length * 2 +
        Math.min(10, a.lines / 40);
      const scoreB =
        (b.isEntrypoint ? 40 : 0) +
        b.fanIn * 10 +
        b.exports.length * 2 +
        Math.min(10, b.lines / 40);
      return scoreB - scoreA || a.relativePath.localeCompare(b.relativePath);
    });
}

/** Generate a clean, token-optimized Markdown or XML repository context pack for LLMs. */
export function generateContextPack(report: ScanReport, options: PackOptions = {}): PackResult {
  const format = options.format ?? 'md';
  const maxTokens = Math.max(500, options.maxTokens ?? 16000);
  const includeTree = options.includeTree ?? true;
  const includeGraph = options.includeGraph ?? true;
  const includeSignatures = options.includeSignatures ?? true;
  const includeTests = options.includeTests ?? false;
  const focusGlobs = options.focusGlobs ?? [];

  const ranked = rankFilesForContext(report.packFiles, focusGlobs, includeTests);
  const charBudget = Math.floor(maxTokens * 3.8);
  const reservedFooter = 240;

  if (format === 'xml') {
    return buildXmlPack(report, ranked, {
      maxTokens,
      charBudget: charBudget - reservedFooter,
      includeTree,
      includeGraph,
      includeSignatures,
      focusGlobs,
    });
  }

  return buildMarkdownPack(report, ranked, {
    maxTokens,
    charBudget: charBudget - reservedFooter,
    includeTree,
    includeGraph,
    includeSignatures,
    focusGlobs,
  });
}

interface InternalPackArgs {
  maxTokens: number;
  charBudget: number;
  includeTree: boolean;
  includeGraph: boolean;
  includeSignatures: boolean;
  focusGlobs: string[];
}

function buildMarkdownPack(
  report: ScanReport,
  ranked: FileSummaryForPack[],
  args: InternalPackArgs,
): PackResult {
  const sections: string[] = [];
  const skippedSensitive = report.stats.skippedSensitiveFiles ?? [];
  const langs =
    report.languages.map((l) => `${l.language} (${l.percentage}%)`).join(', ') || 'none';

  sections.push(
    [
      `# RepoProbe Context Pack: ${report.projectName}`,
      '',
      `> Generated ${report.generatedAt} • Health Score: **${report.score.overall}/100 (${report.score.grade})**`,
      '',
      '## Overview',
      `- **Files**: ${report.stats.totalFiles} (${report.stats.codeLines.toLocaleString()} code lines, ${formatBytes(report.stats.totalBytes)})`,
      `- **Languages**: ${langs}`,
      `- **Entrypoints**: ${
        report.deadCode.entrypoints
          .slice(0, 12)
          .map((e) => `\`${e}\``)
          .join(', ') || 'none detected'
      }`,
      `- **Circular Dependencies**: ${report.graph.cycles.length}`,
      `- **Dead Code**: ${report.deadCode.unusedFiles.length} unused files, ${report.deadCode.unusedExports.length} unused exports, ${report.deadCode.unusedDependencies.length} unused deps`,
      `- **Security Findings**: ${report.security.findings.length}`,
      ...(skippedSensitive.length > 0
        ? [
            `- **Safety Filter**: Skipped ${skippedSensitive.length} sensitive file(s) (env/key/credential files) to prevent accidental secret exposure.`,
          ]
        : []),
      ...(args.focusGlobs.length > 0
        ? [`- **Focus Globs**: ${args.focusGlobs.map((g) => `\`${g}\``).join(', ')}`]
        : []),
    ].join('\n'),
  );

  // Top risks snapshot
  if (report.score.recommendations.length > 0) {
    sections.push(
      [
        '## Key Architectural Risks & Priorities',
        ...report.score.recommendations
          .slice(0, 5)
          .map((r) => `- **[${r.impact.toUpperCase()}]** ${r.title} — ${r.detail}`),
      ].join('\n'),
    );
  }

  let current = sections.join('\n\n');

  if (args.includeTree && current.length < args.charBudget * 0.75) {
    const tree = buildCompactTree(ranked, 100);
    const block = `\n\n## Directory Structure\n\`\`\`text\n${tree}\n\`\`\``;
    if (current.length + block.length <= args.charBudget) {
      current += block;
    }
  }

  if (args.includeGraph && current.length < args.charBudget * 0.85) {
    const graphLines: string[] = [];
    if (report.graph.hubs.length > 0) {
      graphLines.push('### Core Hubs (Highest Coupling & Blast Radius)');
      for (const hub of report.graph.hubs.slice(0, 8)) {
        graphLines.push(
          `- \`${hub.file}\` (fan-in: ${hub.fanIn}, fan-out: ${hub.fanOut}, blast radius: ${hub.blastRadius})`,
        );
      }
    }
    if (report.graph.cycles.length > 0) {
      graphLines.push('', '### Circular Dependencies');
      for (const cycle of report.graph.cycles.slice(0, 8)) {
        graphLines.push(
          `- [${cycle.isTypeOnly ? 'type-only' : 'runtime'}] ${cycle.files.join(' → ')}`,
        );
      }
    }
    if (graphLines.length > 0) {
      const block = `\n\n## Dependency Architecture\n${graphLines.join('\n')}`;
      if (current.length + block.length <= args.charBudget) {
        current += block;
      }
    }
  }

  let filesIncluded = 0;
  let truncated = false;

  if (args.includeSignatures) {
    const sigBlocks: string[] = [];
    for (const file of ranked) {
      const roleTags: string[] = [];
      if (file.isEntrypoint) roleTags.push('entrypoint');
      if (file.fanIn > 0) roleTags.push(`imported by ${file.fanIn}`);
      const roleStr = roleTags.length > 0 ? ` — *${roleTags.join(', ')}*` : '';

      const lines: string[] = [`### \`${file.relativePath}\` (${file.lines}L)${roleStr}`];
      if (file.imports.length > 0) {
        lines.push(
          `- **Imports**: ${file.imports
            .slice(0, 8)
            .map((i) => `\`${i}\``)
            .join(', ')}${file.imports.length > 8 ? ` (+${file.imports.length - 8})` : ''}`,
        );
      }
      if (file.exports.length > 0) {
        lines.push(
          '```' + (file.language === 'python' ? 'py' : file.language === 'go' ? 'go' : 'ts'),
        );
        for (const exp of file.exports.slice(0, 18)) {
          if (exp.doc) lines.push(`// ${exp.doc}`);
          lines.push(exp.signature);
        }
        if (file.exports.length > 18) {
          lines.push(`// ... +${file.exports.length - 18} more exports`);
        }
        lines.push('```');
      } else {
        lines.push('- *(no public exports)*');
      }

      const block = lines.join('\n');
      if (current.length + 26 + sigBlocks.join('\n\n').length + block.length > args.charBudget) {
        truncated = true;
        break;
      }
      sigBlocks.push(block);
      filesIncluded += 1;
    }

    if (sigBlocks.length > 0) {
      current += `\n\n## Module Interfaces & Exports\n\n${sigBlocks.join('\n\n')}`;
    }
  } else {
    filesIncluded = ranked.length;
  }

  const footer = `\n\n---\n*Token budget: ~${estimateTokens(current).toLocaleString()} / ${args.maxTokens.toLocaleString()} est. tokens • ${filesIncluded}/${ranked.length} modules summarized${truncated ? ' (trimmed to fit budget)' : ''}.*`;
  const finalContent = current + footer;

  return {
    content: finalContent,
    format: 'md',
    estimatedTokens: estimateTokens(finalContent),
    maxTokens: args.maxTokens,
    filesIncluded,
    filesTotal: ranked.length,
    truncated,
  };
}

function buildXmlPack(
  report: ScanReport,
  ranked: FileSummaryForPack[],
  args: InternalPackArgs,
): PackResult {
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(
    `<repoprobe_context project="${escapeXml(report.projectName)}" score="${report.score.overall}" grade="${report.score.grade}" generated_at="${escapeXml(report.generatedAt)}">`,
  );
  const skippedSensitive = report.stats.skippedSensitiveFiles ?? [];
  parts.push(`  <overview>`);
  parts.push(
    `    <stats files="${report.stats.totalFiles}" code_lines="${report.stats.codeLines}" bytes="${report.stats.totalBytes}" cycles="${report.graph.cycles.length}" unused_files="${report.deadCode.unusedFiles.length}" unused_exports="${report.deadCode.unusedExports.length}" unused_deps="${report.deadCode.unusedDependencies.length}" security_findings="${report.security.findings.length}" sensitive_files_skipped="${skippedSensitive.length}" />`,
  );
  parts.push(
    `    <languages>${report.languages.map((l) => `<language name="${escapeXml(l.language)}" percentage="${l.percentage}" files="${l.files}" />`).join('')}</languages>`,
  );
  parts.push(`  </overview>`);

  let current = parts.join('\n');

  if (args.includeTree && current.length < args.charBudget * 0.72) {
    const tree = buildCompactTree(ranked, 100);
    const block = `\n  <directory_tree>\n${escapeXml(tree)}\n  </directory_tree>`;
    if (current.length + block.length <= args.charBudget) {
      current += block;
    }
  }

  if (args.includeGraph && current.length < args.charBudget * 0.85) {
    const cycleTags = report.graph.cycles
      .slice(0, 10)
      .map(
        (c) =>
          `    <cycle type="${c.isTypeOnly ? 'type-only' : 'runtime'}">${escapeXml(c.files.join(' -> '))}</cycle>`,
      );
    const hubTags = report.graph.hubs
      .slice(0, 8)
      .map(
        (h) =>
          `    <hub file="${escapeXml(h.file)}" fan_in="${h.fanIn}" fan_out="${h.fanOut}" blast_radius="${h.blastRadius}" />`,
      );
    if (cycleTags.length > 0 || hubTags.length > 0) {
      const block = `\n  <architecture>\n${[...hubTags, ...cycleTags].join('\n')}\n  </architecture>`;
      if (current.length + block.length <= args.charBudget) {
        current += block;
      }
    }
  }

  let filesIncluded = 0;
  let truncated = false;

  if (args.includeSignatures) {
    const moduleBlocks: string[] = [];
    for (const file of ranked) {
      const expLines = file.exports
        .slice(0, 18)
        .map(
          (e) =>
            `      <export name="${escapeXml(e.name)}" kind="${escapeXml(e.kind)}" line="${e.line}">${escapeXml(e.signature)}</export>`,
        );
      const impAttr = escapeXml(file.imports.slice(0, 8).join(','));
      const block = [
        `    <module path="${escapeXml(file.relativePath)}" lang="${file.language}" lines="${file.lines}" entrypoint="${file.isEntrypoint}" fan_in="${file.fanIn}" imports="${impAttr}">`,
        ...expLines,
        `    </module>`,
      ].join('\n');

      if (current.length + 40 + moduleBlocks.join('\n').length + block.length > args.charBudget) {
        truncated = true;
        break;
      }
      moduleBlocks.push(block);
      filesIncluded += 1;
    }

    if (moduleBlocks.length > 0) {
      current += `\n  <modules>\n${moduleBlocks.join('\n')}\n  </modules>`;
    }
  } else {
    filesIncluded = ranked.length;
  }

  const approxTokens = estimateTokens(current + '\n</repoprobe_context>');
  const finalContent = `${current}\n  <budget estimated_tokens="${approxTokens}" max_tokens="${args.maxTokens}" files_included="${filesIncluded}" files_total="${ranked.length}" truncated="${truncated}" />\n</repoprobe_context>`;

  return {
    content: finalContent,
    format: 'xml',
    estimatedTokens: estimateTokens(finalContent),
    maxTokens: args.maxTokens,
    filesIncluded,
    filesTotal: ranked.length,
    truncated,
  };
}

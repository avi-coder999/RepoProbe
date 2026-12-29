import type {
  CodeLineCounts,
  FunctionMetric,
  ImportedSpecifier,
  LanguageAnalyzer,
  ParsedExport,
  ParsedFile,
  ParsedImport,
} from './types.js';

const GO_EXTENSIONS = ['.go'] as const;
const TEST_FILE_RX = /_test\.go$/;
const ENTRYPOINT_HINT_RX = /(?:^|\/)cmd\/.*\.go$|(?:^|\/)main\.go$/;
const TODO_RX = /\b(?:TODO|FIXME|HACK|XXX)\b/g;

/** Strip Go comments, raw backtick strings, double-quoted strings, and runes preserving newlines. */
function sanitizeGo(content: string): { sanitized: string; lines: CodeLineCounts } {
  let out = '';
  let i = 0;

  while (i < content.length) {
    const ch = content[i] ?? '';
    const next = content[i + 1] ?? '';

    if (ch === '/' && next === '/') {
      while (i < content.length && content[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < content.length && !(content[i] === '*' && content[i + 1] === '/')) {
        if (content[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '`') {
      out += '""';
      i += 1;
      while (i < content.length && content[i] !== '`') {
        if (content[i] === '\n') out += '\n';
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      out += '""';
      i += 1;
      while (i < content.length && content[i] !== '"') {
        if (content[i] === '\\' && i + 1 < content.length) {
          i += 2;
          continue;
        }
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      out += "''";
      i += 1;
      while (i < content.length && content[i] !== "'") {
        if (content[i] === '\\' && i + 1 < content.length) {
          i += 2;
          continue;
        }
        i += 1;
      }
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  const rawLines = content.split(/\r?\n/);
  let code = 0;
  let comment = 0;
  let blank = 0;
  let inBlock = false;
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      blank += 1;
      continue;
    }
    if (inBlock) {
      comment += 1;
      if (trimmed.includes('*/')) inBlock = false;
      continue;
    }
    if (trimmed.startsWith('//')) {
      comment += 1;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      comment += 1;
      if (!trimmed.includes('*/')) inBlock = true;
      continue;
    }
    code += 1;
  }

  return { sanitized: out, lines: { total: rawLines.length, code, comment, blank } };
}

function isExportedGoName(name: string): boolean {
  const first = name[0];
  return first !== undefined && first >= 'A' && first <= 'Z';
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function deriveGoPackageAlias(importPath: string): string {
  const parts = importPath.split('/');
  const last = parts[parts.length - 1] ?? importPath;
  // Strip version suffix like /v2
  if (/^v\d+$/.test(last) && parts.length >= 2) {
    return parts[parts.length - 2] ?? last;
  }
  return last;
}

function findMatchingBrace(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

const GO_DECISION_RX = /\b(?:if|for|case|select)\b|&&|\|\|/g;

export function analyzeGo(relativePath: string, content: string): ParsedFile {
  const { sanitized, lines } = sanitizeGo(content);
  const imports: ParsedImport[] = [];
  const exports: ParsedExport[] = [];
  const functions: FunctionMetric[] = [];
  const references = new Set<string>();
  const memberAccesses = new Set<string>();

  const pkgMatch = /^\s*package\s+([A-Za-z_][A-Za-z0-9_]*)/m.exec(sanitized);
  const packageName = pkgMatch?.[1];
  let hasMainFunc = false;

  // In Go syntax, import declarations are only legal immediately after `package`
  // and before the first func/type/const/var declaration. Limiting our scan to the
  // comment-stripped import header eliminates false positives inside strings.
  const noCommentContent = content
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
  const firstDeclMatch = /^(?:func|type|const|var)\b/m.exec(noCommentContent);
  const importHeader =
    firstDeclMatch?.index !== undefined
      ? noCommentContent.slice(0, firstDeclMatch.index)
      : noCommentContent;

  // Grouped import blocks: `import ( ... )`
  for (const block of importHeader.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
    const body = block[1] ?? '';
    const baseLine = lineNumberAt(importHeader, block.index ?? 0);
    const bodyLines = body.split(/\r?\n/);
    for (let i = 0; i < bodyLines.length; i++) {
      const entry = (bodyLines[i] ?? '').trim();
      if (!entry) continue;
      const m = /^(?:([A-Za-z0-9_.$]+)\s+)?(?:"([^"]+)"|`([^`]+)`)$/.exec(entry);
      const source = m?.[2] ?? m?.[3];
      if (!source) continue;
      const alias = m?.[1];
      const specifiers: ImportedSpecifier[] =
        alias === '_'
          ? []
          : [
              {
                importedName: '*',
                localName: alias === '.' ? '.' : (alias ?? deriveGoPackageAlias(source)),
                isTypeOnly: false,
              },
            ];
      imports.push({
        source,
        kind: 'static',
        line: baseLine + i,
        isTypeOnly: false,
        isSideEffect: alias === '_',
        specifiers,
      });
    }
  }

  // Single-line imports: `import [alias] "path"`
  for (const single of importHeader.matchAll(
    /^\s*import\s+(?:([A-Za-z0-9_.$]+)\s+)?(?:"([^"]+)"|`([^`]+)`)/gm,
  )) {
    const source = single[2] ?? single[3];
    if (!source) continue;
    const alias = single[1];
    const line = lineNumberAt(importHeader, single.index ?? 0);
    imports.push({
      source,
      kind: 'static',
      line,
      isTypeOnly: false,
      isSideEffect: alias === '_',
      specifiers:
        alias === '_'
          ? []
          : [
              {
                importedName: '*',
                localName: alias === '.' ? '.' : (alias ?? deriveGoPackageAlias(source)),
                isTypeOnly: false,
              },
            ],
    });
  }

  let totalComplexity = 1;
  let maxNestingDepth = 0;

  // Functions & methods
  const funcRx =
    /^func\s+(?:\(([^)]+)\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]+\])?\s*\(([^)]*)\)\s*([^{\n]*)\{/gm;
  for (const match of sanitized.matchAll(funcRx)) {
    const receiver = match[1]?.trim();
    const name = match[2] ?? '';
    const paramsRaw = match[3]?.trim() ?? '';
    const returnsRaw = match[4]?.trim() ?? '';
    const startIdx = match.index ?? 0;
    const startLine = lineNumberAt(sanitized, startIdx);
    const openBrace = startIdx + match[0].length - 1;
    const closeBrace = findMatchingBrace(sanitized, openBrace);
    const endLine = lineNumberAt(sanitized, closeBrace);
    const body = sanitized.slice(openBrace, closeBrace + 1);

    if (name === 'main' && packageName === 'main' && !receiver) {
      hasMainFunc = true;
    }

    const decisions = body.match(GO_DECISION_RX);
    const complexity = 1 + (decisions ? decisions.length : 0);
    totalComplexity += Math.max(0, complexity - 1);

    // Measure brace nesting depth relative to function body
    let depth = 0;
    let peak = 0;
    for (const ch of body) {
      if (ch === '{') {
        depth += 1;
        if (depth - 1 > peak) peak = depth - 1;
      } else if (ch === '}') {
        depth = Math.max(0, depth - 1);
      }
    }
    if (peak > maxNestingDepth) maxNestingDepth = peak;

    functions.push({
      name: receiver ? `(${receiver}) ${name}` : name,
      line: startLine,
      endLine,
      lines: Math.max(1, endLine - startLine + 1),
      complexity,
      params: paramsRaw ? paramsRaw.split(',').filter((p) => p.trim()).length : 0,
    });

    if (isExportedGoName(name) && packageName !== 'main') {
      const sig = `func ${receiver ? `(${receiver}) ` : ''}${name}(${paramsRaw})${returnsRaw ? ` ${returnsRaw}` : ''}`;
      exports.push({
        name,
        localName: name,
        kind: receiver ? 'method' : 'function',
        line: startLine,
        isTypeOnly: false,
        isDefault: false,
        signature: sig.length > 140 ? `${sig.slice(0, 137)}...` : sig,
      });
    }
  }

  // Exported types (`type Name struct|interface|...`)
  for (const m of sanitized.matchAll(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+([^\n{]+)/gm)) {
    const name = m[1] ?? '';
    const rhs = m[2]?.trim() ?? '';
    if (!isExportedGoName(name) || packageName === 'main') continue;
    const line = lineNumberAt(sanitized, m.index ?? 0);
    const kind = rhs.startsWith('interface')
      ? 'interface'
      : rhs.startsWith('struct')
        ? 'struct'
        : 'type';
    exports.push({
      name,
      localName: name,
      kind,
      line,
      isTypeOnly: kind === 'interface' || kind === 'type',
      isDefault: false,
      signature: `type ${name} ${rhs}`.slice(0, 140),
    });
  }

  // Exported top-level const/var single declarations
  for (const m of sanitized.matchAll(/^(?:const|var)\s+([A-Z][A-Za-z0-9_]*)\b/gm)) {
    const name = m[1] ?? '';
    if (packageName === 'main') continue;
    const line = lineNumberAt(sanitized, m.index ?? 0);
    exports.push({
      name,
      localName: name,
      kind: m[0].startsWith('const') ? 'const' : 'variable',
      line,
      isTypeOnly: false,
      isDefault: false,
      signature: m[0].trim(),
    });
  }

  // Member accesses (`pkg.Symbol`) and identifiers
  for (const m of sanitized.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    if (m[1] && m[2]) memberAccesses.add(`${m[1]}.${m[2]}`);
  }
  for (const m of sanitized.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    if (m[1]) references.add(m[1]);
  }

  const todoMatches = content.match(TODO_RX);

  return {
    relativePath,
    language: 'go',
    lines,
    imports,
    exports,
    reExports: [],
    references: [...references],
    memberAccesses: [...memberAccesses],
    functions,
    cyclomaticComplexity: totalComplexity,
    maxNestingDepth,
    todoCount: todoMatches ? todoMatches.length : 0,
    anyCount: 0,
    isEntrypointHint:
      (packageName === 'main' && hasMainFunc) || ENTRYPOINT_HINT_RX.test(relativePath),
    isTestFile: TEST_FILE_RX.test(relativePath),
    packageName,
  };
}

export const goAnalyzer: LanguageAnalyzer = {
  id: 'go',
  displayName: 'Go',
  extensions: GO_EXTENSIONS,
  analyze: analyzeGo,
};

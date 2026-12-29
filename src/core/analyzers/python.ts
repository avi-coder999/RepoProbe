import type {
  CodeLineCounts,
  FunctionMetric,
  ImportedSpecifier,
  LanguageAnalyzer,
  ParsedExport,
  ParsedFile,
  ParsedImport,
  ParsedReExport,
} from './types.js';

const PY_EXTENSIONS = ['.py', '.pyi'] as const;
const TEST_FILE_RX = /(?:^|\/)(?:tests?\/|test_[^/]+\.py$|[^/]+_test\.py$|conftest\.py$)/;
const ENTRYPOINT_HINT_RX =
  /(?:^|\/)(?:main|app|wsgi|asgi|manage|cli|server|setup|__main__|__init__)\.py$/;
const TODO_RX = /\b(?:TODO|FIXME|HACK|XXX)\b/g;

/**
 * Strip Python comments and replace string contents with empty quotes while
 * preserving line counts and triple-quoted strings cleanly.
 */
function stripStringsAndComments(content: string): { sanitized: string; lines: CodeLineCounts } {
  let out = '';
  let i = 0;
  let inTriple: string | null = null;
  let inString: string | null = null;

  while (i < content.length) {
    const ch = content[i] ?? '';
    const next3 = content.slice(i, i + 3);

    if (inTriple) {
      if (next3 === inTriple) {
        out += '""';
        inTriple = null;
        i += 3;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
      continue;
    }

    if (inString) {
      if (ch === '\\' && i + 1 < content.length) {
        if (content[i + 1] === '\n') out += '\n';
        i += 2;
        continue;
      }
      if (ch === inString) {
        out += ch;
        inString = null;
      } else if (ch === '\n') {
        out += '\n';
        inString = null;
      }
      i += 1;
      continue;
    }

    if (ch === '#') {
      while (i < content.length && content[i] !== '\n') i += 1;
      continue;
    }

    if (next3 === '"""' || next3 === "'''") {
      inTriple = next3;
      out += '""';
      i += 3;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Count code/comment/blank lines from original source
  const rawLines = content.split(/\r?\n/);
  let code = 0;
  let comment = 0;
  let blank = 0;
  let inDoc = false;
  let docQuote = '';

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      blank += 1;
      continue;
    }
    if (inDoc) {
      comment += 1;
      if (trimmed.includes(docQuote)) inDoc = false;
      continue;
    }
    if (trimmed.startsWith('#')) {
      comment += 1;
      continue;
    }
    if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      docQuote = trimmed.slice(0, 3);
      comment += 1;
      const rest = trimmed.slice(3);
      if (!rest.includes(docQuote)) inDoc = true;
      continue;
    }
    code += 1;
  }

  return {
    sanitized: out,
    lines: { total: rawLines.length, code, comment, blank },
  };
}

/** Join multi-line parenthesized statements (e.g. `from x import (\n a,\n b\n)`). */
function collectLogicalStatements(
  sanitized: string,
): Array<{ line: number; indent: number; text: string }> {
  const physical = sanitized.split(/\r?\n/);
  const result: Array<{ line: number; indent: number; text: string }> = [];
  let buf = '';
  let startLine = 1;
  let startIndent = 0;
  let parenDepth = 0;

  for (let idx = 0; idx < physical.length; idx++) {
    const raw = physical[idx] ?? '';
    const trimmed = raw.trim();
    if (parenDepth === 0) {
      if (!trimmed) continue;
      startLine = idx + 1;
      startIndent = raw.length - raw.trimStart().length;
      buf = trimmed;
    } else {
      buf += ` ${trimmed}`;
    }

    for (const ch of raw) {
      if (ch === '(' || ch === '[' || ch === '{') parenDepth += 1;
      else if ((ch === ')' || ch === ']' || ch === '}') && parenDepth > 0) parenDepth -= 1;
    }

    if (buf.endsWith('\\')) {
      buf = buf.slice(0, -1).trimEnd();
      parenDepth = Math.max(parenDepth, 1);
      if (idx + 1 < physical.length && parenDepth === 1) {
        // One-shot line continuation handled next iteration
        const nextLine = (physical[idx + 1] ?? '').trim();
        buf += ` ${nextLine}`;
        idx += 1;
        parenDepth = 0;
      }
    }

    if (parenDepth === 0 && buf.trim()) {
      result.push({ line: startLine, indent: startIndent, text: buf.trim() });
      buf = '';
    }
  }

  if (buf.trim()) {
    result.push({ line: startLine, indent: startIndent, text: buf.trim() });
  }

  return result;
}

function extractExplicitAll(content: string): Set<string> | null {
  const match = /^__all__\s*=\s*[[(]([\s\S]*?)[\])]/m.exec(content);
  if (!match || !match[1]) return null;
  const names = new Set<string>();
  for (const m of match[1].matchAll(/["']([A-Za-z_][A-Za-z0-9_]*)["']/g)) {
    if (m[1]) names.add(m[1]);
  }
  return names;
}

function extractDocstring(rawLines: string[], defLineIdx: number): string | undefined {
  for (let i = defLineIdx + 1; i < Math.min(rawLines.length, defLineIdx + 4); i++) {
    const t = (rawLines[i] ?? '').trim();
    if (!t) continue;
    const match = /^(?:"""|''')([^"']*)/.exec(t);
    if (match?.[1]?.trim()) {
      return match[1].trim().slice(0, 140);
    }
    break;
  }
  return undefined;
}

const DECISION_RX = /\b(?:if|elif|for|while|except|and|or)\b/g;

export function analyzePython(relativePath: string, content: string): ParsedFile {
  const { sanitized, lines } = stripStringsAndComments(content);
  const rawLines = content.split(/\r?\n/);
  const stmts = collectLogicalStatements(sanitized);
  const explicitAll = extractExplicitAll(content);
  const isInitFile = relativePath.endsWith('__init__.py');

  const imports: ParsedImport[] = [];
  const exports: ParsedExport[] = [];
  const reExports: ParsedReExport[] = [];
  const functions: FunctionMetric[] = [];
  const references = new Set<string>();
  const memberAccesses = new Set<string>();

  let hasMainGuard = false;
  let totalComplexity = 1;
  let maxNestingDepth = 0;

  // Track functions by indentation blocks
  const openFn: {
    name: string;
    line: number;
    indent: number;
    params: number;
    complexity: number;
  }[] = [];

  function flushFunctions(currentIndent: number, currentLine: number): void {
    while (openFn.length > 0) {
      const top = openFn[openFn.length - 1];
      if (!top || top.indent < currentIndent) break;
      openFn.pop();
      const endLine = Math.max(top.line, currentLine - 1);
      functions.push({
        name: top.name,
        line: top.line,
        endLine,
        lines: Math.max(1, endLine - top.line + 1),
        complexity: top.complexity,
        params: top.params,
      });
      totalComplexity += Math.max(0, top.complexity - 1);
    }
  }

  for (const stmt of stmts) {
    const { line, indent, text } = stmt;

    if (
      indent === 0 &&
      /if\s+__name__\s*==\s*["']__main__["']\s*:/.test(rawLines[line - 1] ?? '')
    ) {
      hasMainGuard = true;
    }

    flushFunctions(indent, line);

    // Track nesting depth inside current function
    const currentFn = openFn[openFn.length - 1];
    if (currentFn && /^(?:if|elif|for|while|with|try|except|match)\b/.test(text)) {
      const relDepth = Math.max(1, Math.round((indent - currentFn.indent) / 4));
      if (relDepth > maxNestingDepth) maxNestingDepth = relDepth;
    }

    // Count complexity inside active function
    const decisions = text.match(DECISION_RX);
    if (decisions && currentFn) {
      currentFn.complexity += decisions.length;
    }

    // `from pkg import a as b, c`
    const fromMatch = /^from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(.+)$/.exec(
      text,
    );
    if (fromMatch?.[1] && fromMatch[2]) {
      const source = fromMatch[1];
      let clause = fromMatch[2].trim();
      if (clause.startsWith('(') && clause.endsWith(')')) {
        clause = clause.slice(1, -1);
      }
      const specifiers: ImportedSpecifier[] = [];
      for (const rawItem of clause.split(',')) {
        const item = rawItem.trim();
        if (!item) continue;
        if (item === '*') {
          specifiers.push({ importedName: '*', localName: '*', isTypeOnly: false });
          if (isInitFile) {
            reExports.push({ source, line, exportAll: true, isTypeOnly: false, specifiers: [] });
          }
          continue;
        }
        const asParts = item.split(/\s+as\s+/);
        const importedName = asParts[0]?.trim() ?? '';
        const localName = asParts[1]?.trim() ?? importedName;
        if (importedName) {
          specifiers.push({ importedName, localName, isTypeOnly: false });
          if (isInitFile || (explicitAll && explicitAll.has(localName))) {
            reExports.push({
              source,
              line,
              exportAll: false,
              isTypeOnly: false,
              specifiers: [{ exportedName: localName, localName: importedName, isTypeOnly: false }],
            });
          }
        }
      }
      imports.push({
        source,
        kind: isInitFile && indent === 0 ? 're-export' : 'static',
        line,
        isTypeOnly: false,
        isSideEffect: false,
        specifiers,
      });
      continue;
    }

    // `import a, b as c`
    const impMatch = /^import\s+(.+)$/.exec(text);
    if (impMatch?.[1] && !text.startsWith('import(')) {
      const items = impMatch[1].split(',');
      for (const rawItem of items) {
        const item = rawItem.trim();
        if (!item) continue;
        const asParts = item.split(/\s+as\s+/);
        const mod = asParts[0]?.trim() ?? '';
        const alias = asParts[1]?.trim() ?? mod.split('.')[0] ?? mod;
        if (mod) {
          imports.push({
            source: mod,
            kind: 'static',
            line,
            isTypeOnly: false,
            isSideEffect: false,
            specifiers: [{ importedName: '*', localName: alias, isTypeOnly: false }],
          });
        }
      }
      continue;
    }

    // `def` / `async def`
    const defMatch =
      /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*?)\)(?:\s*->\s*([^:]+))?\s*:/.exec(
        text,
      );
    if (defMatch?.[1]) {
      const name = defMatch[1];
      const rawParams = (defMatch[2] ?? '').trim();
      const params = rawParams ? rawParams.split(',').filter((p) => p.trim()).length : 0;
      const returnType = defMatch[3]?.trim();
      const sig = `${text.startsWith('async ') ? 'async ' : ''}def ${name}(${rawParams})${returnType ? ` -> ${returnType}` : ''}`;

      openFn.push({ name, line, indent, params, complexity: 1 });

      const isPublic = explicitAll ? explicitAll.has(name) : !name.startsWith('_');
      if (indent === 0 && isPublic) {
        exports.push({
          name,
          localName: name,
          kind: 'function',
          line,
          isTypeOnly: false,
          isDefault: false,
          signature: sig.length > 140 ? `${sig.slice(0, 137)}...` : sig,
          doc: extractDocstring(rawLines, line - 1),
        });
      }
      continue;
    }

    // `class Foo(Bar):`
    const clsMatch = /^class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(([^)]*)\))?\s*:/.exec(text);
    if (clsMatch?.[1]) {
      const name = clsMatch[1];
      const bases = clsMatch[2]?.trim();
      const isPublic = explicitAll ? explicitAll.has(name) : !name.startsWith('_');
      if (indent === 0 && isPublic) {
        exports.push({
          name,
          localName: name,
          kind: 'class',
          line,
          isTypeOnly: false,
          isDefault: false,
          signature: `class ${name}${bases ? `(${bases})` : ''}`,
          doc: extractDocstring(rawLines, line - 1),
        });
      }
      continue;
    }

    // Top-level variable/constant export
    if (indent === 0) {
      const assignMatch = /^([A-Z_][A-Z0-9_]*|[a-z_][A-Za-z0-9_]*)\s*(?::\s*([^=]+))?\s*=/.exec(
        text,
      );
      if (assignMatch?.[1]) {
        const name = assignMatch[1];
        const typeHint = assignMatch[2]?.trim();
        const isPublic = explicitAll ? explicitAll.has(name) : !name.startsWith('_');
        if (isPublic && name !== '__all__') {
          exports.push({
            name,
            localName: name,
            kind: /^[A-Z0-9_]+$/.test(name) ? 'const' : 'variable',
            line,
            isTypeOnly: false,
            isDefault: false,
            signature: typeHint ? `${name}: ${typeHint}` : name,
          });
        }
      }
    }

    // Collect references & attribute accesses (`mod.attr`)
    for (const m of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      if (m[1] && m[2]) memberAccesses.add(`${m[1]}.${m[2]}`);
    }
    for (const m of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      if (m[1]) references.add(m[1]);
    }
  }

  flushFunctions(0, rawLines.length + 1);

  const todoMatches = content.match(TODO_RX);

  return {
    relativePath,
    language: 'python',
    lines,
    imports,
    exports,
    reExports,
    references: [...references],
    memberAccesses: [...memberAccesses],
    functions,
    cyclomaticComplexity: totalComplexity,
    maxNestingDepth,
    todoCount: todoMatches ? todoMatches.length : 0,
    anyCount: (sanitized.match(/\bAny\b/g) ?? []).length,
    isEntrypointHint: hasMainGuard || ENTRYPOINT_HINT_RX.test(relativePath),
    isTestFile: TEST_FILE_RX.test(relativePath),
  };
}

export const pythonAnalyzer: LanguageAnalyzer = {
  id: 'python',
  displayName: 'Python',
  extensions: PY_EXTENSIONS,
  analyze: analyzePython,
};

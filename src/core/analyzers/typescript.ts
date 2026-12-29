import ts from 'typescript';
import type {
  CodeLineCounts,
  ExportKind,
  FunctionMetric,
  ImportedSpecifier,
  LanguageAnalyzer,
  LanguageId,
  ParsedExport,
  ParsedFile,
  ParsedImport,
  ParsedReExport,
} from './types.js';

const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'] as const;
const JS_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs'] as const;

const TEST_FILE_RX =
  /(?:^|\/)(?:__tests__|tests?)\/.*\.(?:[cm]?[jt]sx?)$|\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;
const ENTRYPOINT_HINT_RX =
  /^(?:src\/)?(?:index|main|app|server|cli|entry)\.(?:[cm]?[jt]sx?)$|(?:^|\/)pages\/|(?:^|\/)app\/.*\/(?:page|layout|route|loading|error|template|not-found)\.(?:[jt]sx?)$|(?:^|\/)(?:middleware|instrumentation)\.(?:[jt]s)$|(?:^|\/)(?:vite|vitest|next|nuxt|tailwind|postcss|eslint|tsup|rollup|webpack|jest|babel|playwright)\.config\.(?:[cm]?[jt]s)$/;
const TODO_RX = /\b(?:TODO|FIXME|HACK|XXX)\b/g;

function countLines(content: string): CodeLineCounts {
  const lines = content.split(/\r?\n/);
  let code = 0;
  let comment = 0;
  let blank = 0;
  let inBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      blank += 1;
      continue;
    }
    if (inBlock) {
      comment += 1;
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    if (line.startsWith('//')) {
      comment += 1;
      continue;
    }
    if (line.startsWith('/*')) {
      comment += 1;
      if (!line.includes('*/')) inBlock = true;
      continue;
    }
    code += 1;
  }

  return { total: lines.length, code, comment, blank };
}

function getLine(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function getEndLine(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods ? mods.some((m) => m.kind === kind) : false;
}

function extractLeadingDoc(sf: ts.SourceFile, node: ts.Node): string | undefined {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart());
  if (!ranges || ranges.length === 0) return undefined;
  const last = ranges[ranges.length - 1];
  if (!last) return undefined;
  const raw = sf.text.slice(last.pos, last.end);
  if (!raw.startsWith('/**')) return undefined;
  const cleaned = raw
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\*\s?/, '').trim())
    .find((l) => l.length > 0 && !l.startsWith('@'));
  return cleaned ? cleaned.slice(0, 140) : undefined;
}

function compactSignature(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
}

function buildFunctionSignature(sf: ts.SourceFile, node: ts.FunctionLikeDeclaration): string {
  const text = sf.text.slice(node.getStart(sf), node.body ? node.body.getStart(sf) : node.getEnd());
  return compactSignature(text.replace(/\{$/, '').trim());
}

function scriptKindForPath(relativePath: string): ts.ScriptKind {
  const lower = relativePath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function languageForPath(relativePath: string): LanguageId {
  const lower = relativePath.toLowerCase();
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.mts') ||
    lower.endsWith('.cts')
  ) {
    return 'typescript';
  }
  return 'javascript';
}

function computeComplexityAndDepth(rootNode: ts.Node): { complexity: number; maxDepth: number } {
  let complexity = 1;
  let maxDepth = 0;

  function visit(node: ts.Node, depth: number): void {
    let nextDepth = depth;
    let isDecision = false;

    if (
      ts.isIfStatement(node) ||
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isCatchClause(node) ||
      ts.isCaseClause(node)
    ) {
      isDecision = true;
      nextDepth = depth + 1;
      if (nextDepth > maxDepth) maxDepth = nextDepth;
    } else if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken
      ) {
        isDecision = true;
      }
    }

    if (isDecision) complexity += 1;

    ts.forEachChild(node, (child) => {
      // Do not inflate outer function complexity with nested function declarations
      if (
        rootNode !== node &&
        (ts.isFunctionDeclaration(child) ||
          ts.isFunctionExpression(child) ||
          ts.isArrowFunction(child) ||
          ts.isMethodDeclaration(child))
      ) {
        return;
      }
      visit(child, nextDepth);
    });
  }

  visit(rootNode, 0);
  return { complexity, maxDepth };
}

function extractDeclarationExports(
  sf: ts.SourceFile,
  node: ts.Statement,
  exportsOut: ParsedExport[],
): void {
  const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
  const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
  if (!isExported) return;

  const line = getLine(sf, node);
  const doc = extractLeadingDoc(sf, node);

  if (ts.isFunctionDeclaration(node)) {
    const localName = node.name?.text ?? 'default';
    exportsOut.push({
      name: isDefault ? 'default' : localName,
      localName,
      kind: isDefault ? 'default' : 'function',
      line,
      isTypeOnly: false,
      isDefault,
      signature: buildFunctionSignature(sf, node),
      doc,
    });
    return;
  }

  if (ts.isClassDeclaration(node)) {
    const localName = node.name?.text ?? 'default';
    const heritage = node.heritageClauses
      ? ` ${node.heritageClauses.map((h) => h.getText(sf)).join(' ')}`
      : '';
    const memberSig = node.members
      .filter((m) => !hasModifier(m, ts.SyntaxKind.PrivateKeyword))
      .slice(0, 6)
      .map((m) => {
        if (ts.isMethodDeclaration(m) && m.name) {
          return `${m.name.getText(sf)}(${m.parameters.length})`;
        }
        if (ts.isPropertyDeclaration(m) && m.name) {
          return m.name.getText(sf);
        }
        return null;
      })
      .filter((x): x is string => x !== null);
    const bodyHint = memberSig.length > 0 ? ` { ${memberSig.join('; ')} }` : '';
    exportsOut.push({
      name: isDefault ? 'default' : localName,
      localName,
      kind: isDefault ? 'default' : 'class',
      line,
      isTypeOnly: false,
      isDefault,
      signature: compactSignature(
        `export ${isDefault ? 'default ' : ''}class ${localName}${heritage}${bodyHint}`,
      ),
      doc,
    });
    return;
  }

  if (ts.isInterfaceDeclaration(node)) {
    const name = node.name.text;
    const members = node.members
      .slice(0, 8)
      .map((m) => compactSignature(m.getText(sf).replace(/;$/, '')))
      .join('; ');
    exportsOut.push({
      name,
      localName: name,
      kind: 'interface',
      line,
      isTypeOnly: true,
      isDefault: false,
      signature: compactSignature(
        `export interface ${name} { ${members}${node.members.length > 8 ? '; ...' : ''} }`,
      ),
      doc,
    });
    return;
  }

  if (ts.isTypeAliasDeclaration(node)) {
    const name = node.name.text;
    exportsOut.push({
      name,
      localName: name,
      kind: 'type',
      line,
      isTypeOnly: true,
      isDefault: false,
      signature: compactSignature(node.getText(sf)),
      doc,
    });
    return;
  }

  if (ts.isEnumDeclaration(node)) {
    const name = node.name.text;
    const members = node.members
      .slice(0, 8)
      .map((m) => m.name.getText(sf))
      .join(', ');
    exportsOut.push({
      name,
      localName: name,
      kind: 'enum',
      line,
      isTypeOnly: false,
      isDefault: false,
      signature: compactSignature(
        `export enum ${name} { ${members}${node.members.length > 8 ? ', ...' : ''} }`,
      ),
      doc,
    });
    return;
  }

  if (ts.isVariableStatement(node)) {
    const isConst = (node.declarationList.flags & ts.NodeFlags.Const) !== 0;
    const kind: ExportKind = isConst ? 'const' : 'variable';
    for (const decl of node.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) {
        const name = decl.name.text;
        const typeText = decl.type ? `: ${decl.type.getText(sf)}` : '';
        const isFnInit =
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer));
        const sig = isFnInit
          ? `export ${isConst ? 'const' : 'let'} ${name} = ${buildFunctionSignature(sf, decl.initializer)}`
          : `export ${isConst ? 'const' : 'let'} ${name}${typeText}`;
        exportsOut.push({
          name,
          localName: name,
          kind: isFnInit ? 'function' : kind,
          line: getLine(sf, decl),
          isTypeOnly: false,
          isDefault: false,
          signature: compactSignature(sig),
          doc,
        });
      }
    }
  }
}

export function analyzeTypeScriptLike(relativePath: string, content: string): ParsedFile {
  const language = languageForPath(relativePath);
  const sf = ts.createSourceFile(
    relativePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForPath(relativePath),
  );

  const imports: ParsedImport[] = [];
  const exports: ParsedExport[] = [];
  const reExports: ParsedReExport[] = [];
  const references = new Set<string>();
  const memberAccesses = new Set<string>();
  const functions: FunctionMetric[] = [];
  let maxNestingDepth = 0;
  let totalComplexity = 1;
  let anyCount = 0;
  const todoMatches = content.match(TODO_RX);

  function addImport(imp: ParsedImport): void {
    imports.push(imp);
  }

  // Pass 1: top-level declarations, imports, exports, re-exports, CommonJS
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const source = stmt.moduleSpecifier.text;
      const clause = stmt.importClause;
      const isTypeOnly = Boolean(clause?.isTypeOnly);
      const specifiers: ImportedSpecifier[] = [];

      if (clause) {
        if (clause.name) {
          specifiers.push({
            importedName: 'default',
            localName: clause.name.text,
            isTypeOnly,
          });
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            specifiers.push({
              importedName: '*',
              localName: clause.namedBindings.name.text,
              isTypeOnly,
            });
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              specifiers.push({
                importedName: (el.propertyName ?? el.name).text,
                localName: el.name.text,
                isTypeOnly: isTypeOnly || el.isTypeOnly,
              });
            }
          }
        }
      }

      const allTypeOnly =
        isTypeOnly || (specifiers.length > 0 && specifiers.every((s) => s.isTypeOnly));

      addImport({
        source,
        kind: allTypeOnly ? 'type-only' : 'static',
        line: getLine(sf, stmt),
        isTypeOnly: allTypeOnly,
        isSideEffect: !clause,
        specifiers,
      });
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const source = stmt.moduleSpecifier.text;
        const line = getLine(sf, stmt);
        const isTypeOnly = stmt.isTypeOnly;
        const specifiers: Array<{ exportedName: string; localName: string; isTypeOnly: boolean }> =
          [];

        if (!stmt.exportClause) {
          reExports.push({ source, line, exportAll: true, isTypeOnly, specifiers: [] });
          addImport({
            source,
            kind: isTypeOnly ? 'type-only' : 're-export',
            line,
            isTypeOnly,
            isSideEffect: false,
            specifiers: [{ importedName: '*', localName: '*', isTypeOnly }],
          });
        } else if (ts.isNamespaceExport(stmt.exportClause)) {
          const nsName = stmt.exportClause.name.text;
          reExports.push({
            source,
            line,
            exportAll: true,
            isTypeOnly,
            namespaceAlias: nsName,
            specifiers: [],
          });
          exports.push({
            name: nsName,
            localName: nsName,
            kind: 're-export',
            line,
            isTypeOnly,
            isDefault: false,
            signature: `export * as ${nsName} from '${source}'`,
          });
          addImport({
            source,
            kind: isTypeOnly ? 'type-only' : 're-export',
            line,
            isTypeOnly,
            isSideEffect: false,
            specifiers: [{ importedName: '*', localName: nsName, isTypeOnly }],
          });
        } else if (ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            const localName = (el.propertyName ?? el.name).text;
            const exportedName = el.name.text;
            const elTypeOnly = isTypeOnly || el.isTypeOnly;
            specifiers.push({ exportedName, localName, isTypeOnly: elTypeOnly });
            exports.push({
              name: exportedName,
              localName,
              kind: 're-export',
              line,
              isTypeOnly: elTypeOnly,
              isDefault: exportedName === 'default',
              signature: `export ${elTypeOnly ? 'type ' : ''}{ ${localName === exportedName ? localName : `${localName} as ${exportedName}`} } from '${source}'`,
            });
          }
          const allTypeOnly =
            isTypeOnly || (specifiers.length > 0 && specifiers.every((s) => s.isTypeOnly));
          reExports.push({ source, line, exportAll: false, isTypeOnly: allTypeOnly, specifiers });
          addImport({
            source,
            kind: allTypeOnly ? 'type-only' : 're-export',
            line,
            isTypeOnly: allTypeOnly,
            isSideEffect: false,
            specifiers: specifiers.map((s) => ({
              importedName: s.localName,
              localName: s.exportedName,
              isTypeOnly: s.isTypeOnly,
            })),
          });
        }
      } else if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        const line = getLine(sf, stmt);
        for (const el of stmt.exportClause.elements) {
          const localName = (el.propertyName ?? el.name).text;
          const exportedName = el.name.text;
          const isTypeOnly = stmt.isTypeOnly || el.isTypeOnly;
          references.add(localName);
          exports.push({
            name: exportedName,
            localName,
            kind: exportedName === 'default' ? 'default' : isTypeOnly ? 'type' : 'variable',
            line,
            isTypeOnly,
            isDefault: exportedName === 'default',
            signature: `export ${isTypeOnly ? 'type ' : ''}{ ${localName === exportedName ? localName : `${localName} as ${exportedName}`} }`,
          });
        }
      }
      continue;
    }

    if (ts.isExportAssignment(stmt)) {
      exports.push({
        name: 'default',
        localName: ts.isIdentifier(stmt.expression) ? stmt.expression.text : 'default',
        kind: 'default',
        line: getLine(sf, stmt),
        isTypeOnly: false,
        isDefault: true,
        signature: compactSignature(stmt.getText(sf)),
      });
      continue;
    }

    extractDeclarationExports(sf, stmt, exports);
  }

  // Pass 2: walk full AST for dynamic imports, require(), module.exports, complexity, references, `any`
  function recordFunction(name: string, node: ts.FunctionLikeDeclaration): void {
    const startLine = getLine(sf, node);
    const endLine = getEndLine(sf, node);
    const { complexity, maxDepth } = computeComplexityAndDepth(node.body ?? node);
    functions.push({
      name,
      line: startLine,
      endLine,
      lines: Math.max(1, endLine - startLine + 1),
      complexity,
      params: node.parameters.length,
    });
    totalComplexity += Math.max(0, complexity - 1);
    if (maxDepth > maxNestingDepth) maxNestingDepth = maxDepth;
  }

  function walk(node: ts.Node): void {
    // Count TypeScript `any` type annotations
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      anyCount += 1;
    }

    // Track function metrics
    if (ts.isFunctionDeclaration(node) && node.body) {
      recordFunction(node.name?.text ?? '<anonymous>', node);
    } else if (ts.isMethodDeclaration(node) && node.body) {
      recordFunction(node.name.getText(sf), node);
    } else if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.body) {
      let fnName = '<anonymous>';
      if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
        fnName = node.parent.name.text;
      } else if (ts.isPropertyAssignment(node.parent)) {
        fnName = node.parent.name.getText(sf);
      }
      recordFunction(fnName, node);
    }

    // Dynamic `import('./foo')` and CommonJS `require('./foo')`
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      if (firstArg && ts.isStringLiteralLike(firstArg)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          addImport({
            source: firstArg.text,
            kind: 'dynamic',
            line: getLine(sf, node),
            isTypeOnly: false,
            isSideEffect: false,
            specifiers: [{ importedName: '*', localName: '*', isTypeOnly: false }],
          });
        } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
          const specifiers: ImportedSpecifier[] = [];
          if (ts.isVariableDeclaration(node.parent)) {
            if (ts.isIdentifier(node.parent.name)) {
              specifiers.push({
                importedName: '*',
                localName: node.parent.name.text,
                isTypeOnly: false,
              });
            } else if (ts.isObjectBindingPattern(node.parent.name)) {
              for (const el of node.parent.name.elements) {
                const imported = el.propertyName
                  ? el.propertyName.getText(sf)
                  : el.name.getText(sf);
                specifiers.push({
                  importedName: imported,
                  localName: el.name.getText(sf),
                  isTypeOnly: false,
                });
              }
            }
          }
          addImport({
            source: firstArg.text,
            kind: 'require',
            line: getLine(sf, node),
            isTypeOnly: false,
            isSideEffect: specifiers.length === 0,
            specifiers,
          });
        }
      }
    }

    // CommonJS `module.exports = ...` and `exports.foo = ...`
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      const objText = node.left.expression.getText(sf);
      const prop = node.left.name.text;
      if (objText === 'module' && prop === 'exports') {
        if (ts.isObjectLiteralExpression(node.right)) {
          for (const p of node.right.properties) {
            if ((ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p)) && p.name) {
              const name = p.name.getText(sf);
              exports.push({
                name,
                localName: name,
                kind: 'variable',
                line: getLine(sf, p),
                isTypeOnly: false,
                isDefault: false,
                signature: `module.exports.${name}`,
              });
            }
          }
        } else {
          exports.push({
            name: 'default',
            localName: ts.isIdentifier(node.right) ? node.right.text : 'default',
            kind: 'default',
            line: getLine(sf, node),
            isTypeOnly: false,
            isDefault: true,
            signature: compactSignature(node.getText(sf)),
          });
        }
      } else if (objText === 'exports') {
        exports.push({
          name: prop,
          localName: prop,
          kind: 'variable',
          line: getLine(sf, node),
          isTypeOnly: false,
          isDefault: false,
          signature: `exports.${prop}`,
        });
      }
    }

    // Track `ns.member` accesses for namespace import usage checks
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      memberAccesses.add(`${node.expression.text}.${node.name.text}`);
    }

    // Track identifier references (skip declaration names)
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isDeclName =
        (ts.isFunctionDeclaration(parent) ||
          ts.isClassDeclaration(parent) ||
          ts.isInterfaceDeclaration(parent) ||
          ts.isTypeAliasDeclaration(parent) ||
          ts.isEnumDeclaration(parent) ||
          ts.isVariableDeclaration(parent) ||
          ts.isMethodDeclaration(parent) ||
          ts.isPropertyDeclaration(parent) ||
          ts.isParameter(parent) ||
          ts.isImportClause(parent) ||
          ts.isImportSpecifier(parent) ||
          ts.isNamespaceImport(parent)) &&
        parent.name === node;
      const isImportPart = ts.isPropertyAccessExpression(parent) && parent.name === node;
      if (!isDeclName && !isImportPart) {
        references.add(node.text);
      }
    }

    ts.forEachChild(node, walk);
  }

  walk(sf);

  // Deduplicate exports by (name, line)
  const seenExports = new Set<string>();
  const dedupedExports = exports.filter((exp) => {
    const key = `${exp.name}:${exp.line}`;
    if (seenExports.has(key)) return false;
    seenExports.add(key);
    return true;
  });

  return {
    relativePath,
    language,
    lines: countLines(content),
    imports,
    exports: dedupedExports,
    reExports,
    references: [...references],
    memberAccesses: [...memberAccesses],
    functions,
    cyclomaticComplexity: totalComplexity,
    maxNestingDepth,
    todoCount: todoMatches ? todoMatches.length : 0,
    anyCount,
    isEntrypointHint: ENTRYPOINT_HINT_RX.test(relativePath),
    isTestFile: TEST_FILE_RX.test(relativePath),
  };
}

export const typescriptAnalyzer: LanguageAnalyzer = {
  id: 'typescript',
  displayName: 'TypeScript',
  extensions: TS_EXTENSIONS,
  analyze: analyzeTypeScriptLike,
};

export const javascriptAnalyzer: LanguageAnalyzer = {
  id: 'javascript',
  displayName: 'JavaScript',
  extensions: JS_EXTENSIONS,
  analyze: analyzeTypeScriptLike,
};

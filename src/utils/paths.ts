import path from 'node:path';

/** Convert Windows or mixed path separators to POSIX forward slashes. */
export function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Compute a normalized POSIX path relative to `rootDir`. */
export function relativePosix(rootDir: string, absolutePath: string): string {
  const rel = path.relative(rootDir, absolutePath);
  return toPosix(rel);
}

/** Check whether `candidate` resolves inside `rootDir` (prevents symlink/path escapes). */
export function isInsideRoot(rootDir: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidate);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Return the lowercase file extension including dot, or empty string. */
export function getExt(filePath: string): string {
  return path.posix.extname(toPosix(filePath)).toLowerCase();
}

/** Strip a file extension from a POSIX path. */
export function stripExt(filePath: string): string {
  const posix = toPosix(filePath);
  const ext = path.posix.extname(posix);
  return ext ? posix.slice(0, -ext.length) : posix;
}

/** Return the top-level directory segment (or `(root)` for root files). */
export function topDirectory(relativePath: string): string {
  const posix = toPosix(relativePath);
  const idx = posix.indexOf('/');
  return idx === -1 ? '(root)' : posix.slice(0, idx);
}

/** Format byte size in human-readable units. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 2)} MB`;
}

/** Escape HTML special characters for safe embedding inside markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape XML special characters for safe embedding inside XML packs. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

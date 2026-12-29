import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedVersion: string | null = null;

/** Read RepoProbe's own package.json version cleanly across dev and dist layouts. */
export function getVersion(): string {
  if (cachedVersion) return cachedVersion;
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(currentDir, '..', 'package.json'),
    join(currentDir, '..', '..', 'package.json'),
    join(currentDir, '..', '..', '..', 'package.json'),
  ];

  for (const candidate of candidates) {
    try {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === 'repoprobe' && typeof pkg.version === 'string') {
        cachedVersion = pkg.version;
        return cachedVersion;
      }
    } catch {
      // Try next relative path
    }
  }

  cachedVersion = '1.0.0';
  return cachedVersion;
}

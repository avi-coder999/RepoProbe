import { posix } from 'node:path';
import type { SecurityFinding, SecurityReport } from '../types.js';
import type { RepoManifests } from '../manifests.js';
import { OFFLINE_ADVISORIES } from '../data/advisories.js';
import { parseSemver, satisfiesRange } from '../../utils/semver.js';

interface SecretPattern {
  title: string;
  regex: RegExp;
  severity: 'critical' | 'high';
  fixHint: string;
}

const SECRET_PATTERNS: SecretPattern[] = [
  {
    title: 'Potential AWS Access Key ID committed in source',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    severity: 'critical',
    fixHint:
      'Rotate this key immediately in AWS IAM and move credentials to environment variables or a secrets manager.',
  },
  {
    title: 'Potential GitHub Personal Access Token committed in source',
    regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/,
    severity: 'critical',
    fixHint:
      'Revoke this token in GitHub Settings → Developer settings and inject it via CI secrets.',
  },
  {
    title: 'Potential Stripe live secret key committed in source',
    regex: /\bsk_live_[0-9A-Za-z]{20,}\b/,
    severity: 'critical',
    fixHint: 'Roll the key in the Stripe dashboard and store it outside version control.',
  },
  {
    title: 'Potential Slack bot/user token committed in source',
    regex: /\bxox[baprs]-[0-9]{10,}-[0-9A-Za-z-]{10,}\b/,
    severity: 'high',
    fixHint: 'Revoke the Slack token and load it from environment configuration.',
  },
  {
    title: 'Private cryptographic key header committed in source',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
    severity: 'critical',
    fixHint:
      'Remove the private key from source control, rotate certificates, and purge git history if pushed.',
  },
];

interface SinkPattern {
  languages: Array<'typescript' | 'javascript' | 'python' | 'go'>;
  regex: RegExp;
  severity: 'high' | 'medium' | 'low';
  title: string;
  fixHint: string;
}

const DANGEROUS_SINKS: SinkPattern[] = [
  {
    languages: ['typescript', 'javascript'],
    regex: /\beval\s*\(/,
    severity: 'high',
    title: 'Dynamic code execution via eval()',
    fixHint: 'Avoid eval(); use JSON.parse(), safe lookup maps, or a sandboxed parser.',
  },
  {
    languages: ['typescript', 'javascript'],
    regex: /\bnew\s+Function\s*\(/,
    severity: 'medium',
    title: 'Dynamic code generation via new Function()',
    fixHint: 'Replace runtime code generation with declarative logic where possible.',
  },
  {
    languages: ['typescript', 'javascript'],
    regex: /\bdangerouslySetInnerHTML\b/,
    severity: 'medium',
    title: 'Raw HTML injection surface (dangerouslySetInnerHTML)',
    fixHint: 'Sanitize untrusted HTML with DOMPurify before rendering.',
  },
  {
    languages: ['python'],
    regex: /\bsubprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True/,
    severity: 'high',
    title: 'Shell command injection risk (subprocess with shell=True)',
    fixHint: 'Pass command arguments as a list with shell=False.',
  },
  {
    languages: ['python'],
    regex: /\bpickle\.loads?\s*\(/,
    severity: 'high',
    title: 'Unsafe deserialization via pickle',
    fixHint: 'Avoid unpickling untrusted data; prefer JSON or signed/typed schemas.',
  },
  {
    languages: ['python'],
    regex: /\byaml\.load\s*\((?![^)]*SafeLoader)/,
    severity: 'medium',
    title: 'Unsafe YAML loading without SafeLoader',
    fixHint: 'Use yaml.safe_load() to prevent arbitrary object construction.',
  },
  {
    languages: ['go'],
    regex: /\b(?:md5|sha1)\.New\s*\(/,
    severity: 'low',
    title: 'Weak cryptographic hash algorithm (MD5/SHA-1)',
    fixHint: 'Use crypto/sha256 or crypto/sha512 for integrity or security-sensitive hashing.',
  },
];

/**
 * Strip quoted string literals and inline block/line comments on a single line
 * so dangerous-sink regexes do not falsely flag documentation or log messages.
 * (Secret detection still inspects the raw line because credentials live in strings.)
 */
export function stripStringsAndInlineComments(line: string): string {
  let out = '';
  let i = 0;
  let inQuote: string | null = null;
  let inBlock = false;

  while (i < line.length) {
    const ch = line[i] ?? '';
    const next = line[i + 1] ?? '';

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        out += ' ';
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }

    if (inQuote) {
      if (ch === '\\' && i + 1 < line.length) {
        i += 2;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
        out += ch;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlock = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inQuote = ch;
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/** Mask a secret string completely so no raw credential ever enters reports. */
export function redactSnippet(line: string, match: string): string {
  const prefix = match.slice(0, 4);
  const masked = `${prefix}${'•'.repeat(Math.max(6, Math.min(12, match.length - 4)))}`;
  return line.replace(match, masked).trim().slice(0, 120);
}

interface OsvQueryBatchResponse {
  results?: Array<{ vulns?: Array<{ id?: string; modified?: string }> }>;
}

/** Optional opt-in online vulnerability lookup using the public OSV.dev batch API. */
async function queryOsvBatch(
  manifests: RepoManifests,
): Promise<{ findings: SecurityFinding[]; ok: boolean }> {
  const ecosystemMap = { npm: 'npm', python: 'PyPI', go: 'Go' } as const;
  const queryItems: Array<{
    dep: RepoManifests['allDependencies'][number];
    version: string;
    ecosystem: string;
  }> = [];

  for (const dep of manifests.allDependencies.slice(0, 200)) {
    const semver = parseSemver(dep.version);
    if (!semver) continue;
    queryItems.push({
      dep,
      version: `${semver.major}.${semver.minor}.${semver.patch}`,
      ecosystem: ecosystemMap[dep.ecosystem],
    });
  }
  if (queryItems.length === 0) return { findings: [], ok: true };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.osv.dev/v1/querybatch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        queries: queryItems.map((item) => ({
          package: { name: item.dep.name, ecosystem: item.ecosystem },
          version: item.version,
        })),
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { findings: [], ok: false };
    const data = (await res.json()) as OsvQueryBatchResponse;
    const findings: SecurityFinding[] = [];
    const results = data.results ?? [];
    for (let i = 0; i < results.length; i++) {
      const item = queryItems[i];
      const vulns = results[i]?.vulns ?? [];
      if (!item || vulns.length === 0) continue;
      const firstId = vulns[0]?.id ?? 'OSV';
      findings.push({
        ruleId: 'RP008',
        kind: 'advisory',
        severity: 'high',
        title: `OSV reports ${vulns.length} advisory(ies) for ${item.dep.name}@${item.version}`,
        message: `Affected package in ${item.dep.manifest} (${vulns
          .map((v) => v.id)
          .filter(Boolean)
          .slice(0, 3)
          .join(', ')}).`,
        file: item.dep.manifest,
        packageName: item.dep.name,
        version: item.dep.version,
        advisoryId: firstId,
        fixHint: `Upgrade ${item.dep.name} to a patched release and review https://osv.dev/vulnerability/${firstId}.`,
        confidence: 95,
      });
    }
    return { findings, ok: true };
  } catch {
    return { findings: [], ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export interface SecurityScanInput {
  manifests: RepoManifests;
  sensitiveFiles: string[];
  sourceContents: Array<{
    relativePath: string;
    language: 'typescript' | 'javascript' | 'python' | 'go';
    content: string;
    isTestFile: boolean;
  }>;
  online?: boolean;
}

/** Run offline-first dependency advisory, hygiene, secret, and sink analysis. */
export async function analyzeSecurity(input: SecurityScanInput): Promise<SecurityReport> {
  const { manifests, sensitiveFiles, sourceContents, online = false } = input;
  const findings: SecurityFinding[] = [];
  const seenKey = new Set<string>();

  const ecosystemsSet = new Set<'npm' | 'python' | 'go'>();
  if (manifests.packages.length > 0) ecosystemsSet.add('npm');
  if (manifests.pythonManifests.length > 0) ecosystemsSet.add('python');
  if (manifests.goMods.length > 0) ecosystemsSet.add('go');

  // 1. Offline advisory & insecure specifier checks
  for (const dep of manifests.allDependencies) {
    const ver = dep.version.trim();

    if (ver === '*' || ver === 'latest') {
      findings.push({
        ruleId: 'RP008',
        kind: 'specifier',
        severity: 'medium',
        title: `Unpinned dependency version "${dep.name}": "${ver}"`,
        message: `Floating version specifier in ${dep.manifest} hurts reproducible builds and increases supply-chain risk.`,
        file: dep.manifest,
        packageName: dep.name,
        version: ver,
        fixHint: 'Pin to an explicit semver range (e.g. ^1.2.3) and commit a lockfile.',
        confidence: 95,
      });
    } else if (/^(?:http|git):\/\//i.test(ver)) {
      findings.push({
        ruleId: 'RP008',
        kind: 'specifier',
        severity: 'high',
        title: `Unencrypted dependency URL for "${dep.name}"`,
        message: `Manifest ${dep.manifest} fetches ${dep.name} over insecure protocol (${ver.split(':')[0]}://).`,
        file: dep.manifest,
        packageName: dep.name,
        version: ver,
        fixHint: 'Switch to https:// or a registry-published version with integrity checksums.',
        confidence: 98,
      });
    }

    const depLower = dep.name.toLowerCase();
    for (const adv of OFFLINE_ADVISORIES) {
      if (adv.ecosystem !== dep.ecosystem) continue;
      if (adv.packageName.toLowerCase() !== depLower) continue;
      if (adv.affectedRange === '*' || satisfiesRange(ver, adv.affectedRange)) {
        const key = `${adv.advisoryId}:${dep.manifest}:${dep.name}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        findings.push({
          ruleId: 'RP008',
          kind: adv.kind,
          severity: adv.severity,
          title: adv.title,
          message: `Declared ${dep.name} (${ver}) in ${dep.manifest} matches offline advisory hint ${adv.advisoryId}.`,
          file: dep.manifest,
          packageName: dep.name,
          version: ver,
          advisoryId: adv.advisoryId,
          fixHint: adv.fixHint,
          confidence: 88,
        });
      }
    }
  }

  // 2. Outdated Node engine check
  for (const pkg of manifests.packages) {
    if (pkg.enginesNode) {
      const m = /(?:^|[^\d])(1[0-9]|8|6|4)(?:\.|$)/.exec(pkg.enginesNode);
      if (m?.[1] && Number.parseInt(m[1], 10) < 18) {
        findings.push({
          ruleId: 'RP010',
          kind: 'hygiene',
          severity: 'low',
          title: `Outdated Node.js engine target (${pkg.enginesNode})`,
          message: `${pkg.manifest} targets an end-of-life Node.js release (<18).`,
          file: pkg.manifest,
          fixHint: 'Update engines.node to >=20.0.0 to stay on supported LTS runtimes.',
          confidence: 85,
        });
      }
    }
  }

  // 3. Lockfile hygiene
  const lockBasenames = new Set(manifests.lockfiles.map((l) => posix.basename(l)));
  if (
    manifests.packages.length > 0 &&
    !['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].some((l) =>
      lockBasenames.has(l),
    )
  ) {
    findings.push({
      ruleId: 'RP010',
      kind: 'hygiene',
      severity: 'low',
      title: 'Missing JavaScript/Node.js lockfile',
      message:
        'No package-lock.json, pnpm-lock.yaml, yarn.lock, or bun.lock found for reproducible installs.',
      file: manifests.packages[0]?.manifest,
      fixHint: 'Run npm install / pnpm install / yarn install and commit the generated lockfile.',
      confidence: 90,
    });
  }
  if (
    manifests.goMods.length > 0 &&
    manifests.goMods.some((g) => g.dependencies.length > 0) &&
    !lockBasenames.has('go.sum')
  ) {
    findings.push({
      ruleId: 'RP010',
      kind: 'hygiene',
      severity: 'low',
      title: 'Missing Go checksum file (go.sum)',
      message: 'go.mod declares external modules without a committed go.sum verification file.',
      file: manifests.goMods[0]?.manifest,
      fixHint: 'Run `go mod tidy` and commit go.sum.',
      confidence: 92,
    });
  }

  // 4. Sensitive committed files (.env, *.pem, id_rsa)
  for (const rel of sensitiveFiles) {
    const isKey = /\.(?:pem|key|p12|pfx)$|id_(?:rsa|ed25519|ecdsa)$/i.test(rel);
    findings.push({
      ruleId: 'RP009',
      kind: 'secret',
      severity: isKey ? 'critical' : 'high',
      title: isKey
        ? 'Private key/certificate file present in repository'
        : 'Environment file (.env) present in repository',
      message: `Sensitive file "${rel}" should not be committed to version control.`,
      file: rel,
      fixHint: isKey
        ? 'Remove the key file, rotate credentials, and add the pattern to .gitignore.'
        : 'Add .env to .gitignore and provide a sanitized .env.example instead.',
      confidence: 94,
    });
  }

  // 5. High-precision source secret & dangerous sink scan
  for (const src of sourceContents) {
    const lines = src.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (line.length > 2000) continue; // Skip minified one-liners
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) continue;
      // Respect inline suppression comment
      if (line.includes('repoprobe-ignore')) continue;

      for (const pat of SECRET_PATTERNS) {
        const match = pat.regex.exec(line);
        if (match?.[0]) {
          findings.push({
            ruleId: 'RP009',
            kind: 'secret',
            severity: pat.severity,
            title: pat.title,
            message: `Masked match in ${src.relativePath}:${i + 1}: ${redactSnippet(line, match[0])}`,
            file: src.relativePath,
            line: i + 1,
            fixHint: pat.fixHint,
            confidence: src.isTestFile ? 60 : 95,
          });
        }
      }

      if (src.isTestFile) continue; // Skip noisy sink checks in unit tests
      const sinkLine = stripStringsAndInlineComments(line);
      for (const sink of DANGEROUS_SINKS) {
        if (!sink.languages.includes(src.language)) continue;
        if (sink.regex.test(sinkLine)) {
          // Avoid self-flagging regex literal definitions in static analyzers
          if (src.relativePath.includes('security.ts')) continue;
          findings.push({
            ruleId: 'RP009',
            kind: 'sink',
            severity: sink.severity,
            title: sink.title,
            message: `Detected potentially unsafe pattern at ${src.relativePath}:${i + 1}.`,
            file: src.relativePath,
            line: i + 1,
            fixHint: sink.fixHint,
            confidence: 72,
          });
        }
      }
    }
  }

  // 6. Optional OSV.dev online lookup
  let onlineAuditUsed = false;
  if (online) {
    const osv = await queryOsvBatch(manifests);
    onlineAuditUsed = osv.ok;
    for (const f of osv.findings) {
      const dup = findings.some(
        (existing) =>
          existing.packageName === f.packageName && existing.advisoryId === f.advisoryId,
      );
      if (!dup) findings.push(f);
    }
  }

  const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  findings.sort((a, b) => (order[a.severity] ?? 4) - (order[b.severity] ?? 4));

  return {
    findings,
    onlineAuditUsed,
    lockfilesFound: manifests.lockfiles.sort(),
    ecosystemsDetected: [...ecosystemsSet],
  };
}

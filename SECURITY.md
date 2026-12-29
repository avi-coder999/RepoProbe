# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |
| < 1.0   | :x:                |

## Reporting a Vulnerability

If you discover a security vulnerability in RepoProbe (for example, HTML/XSS
escaping bugs in the generated dashboard, path traversal in the file crawler,
command injection, or ReDoS in pattern matching), **please do not open a public
issue**.

Instead, report it privately via one of the following channels:

1. **GitHub Security Advisories**: Open a private draft advisory in the
   repository's **Security** tab.
2. **Email**: Send details to `security@example.com` (replace with your maintainer email) with:
   - Affected version and runtime (Node.js / Bun version, OS)
   - Minimal reproduction steps or fixture repository
   - Potential impact and suggested fix (if known)

## Response Timeline

- **Acknowledgment**: Within 48 hours
- **Triage & Assessment**: Within 5 business days
- **Fix & Advisory**: Coordinated disclosure once a patch is released

## Security Design Guarantees

- **Offline-first by default**: RepoProbe does not send source code, file paths,
  or dependency manifests over the network unless the user explicitly opts into
  `--online`.
- **No dynamic code execution**: Target repositories are analyzed statically;
  RepoProbe never executes target project code.
- **Secret redaction**: Any matched secret pattern is masked before entering
  terminal, JSON, SARIF, HTML, or context-pack outputs.
- **Safe HTML embedding**: Report payloads embedded in static HTML dashboards
  escape `<`, `>`, `&`, U+2028, and U+2029 to prevent script breakouts and XSS.

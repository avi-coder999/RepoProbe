/** Intentionally unreachable legacy module demonstrating dead-file detection. */
export function formatLegacyDate(input: string): string {
  return input.replace(/-/g, '/');
}

export function evaluateDynamicRule(expr: string): unknown {
  // Intentional sink pattern for security demo
  return eval(expr);
}

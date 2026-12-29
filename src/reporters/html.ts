import type { ScanReport } from '../core/types.js';
import { DASHBOARD_CSS } from './dashboard/compiledCss.js';
import { buildDashboardHtml } from './dashboard/template.js';
import { generateContextPack } from './pack.js';

/** Render a single-file, self-contained, offline interactive HTML dashboard. */
export function renderHtmlReport(report: ScanReport, maxPackTokens = 16000): string {
  const packMd = generateContextPack(report, { format: 'md', maxTokens: maxPackTokens });
  const packXml = generateContextPack(report, { format: 'xml', maxTokens: maxPackTokens });
  return buildDashboardHtml(report, DASHBOARD_CSS, packMd, packXml);
}

import type { ScanReport } from '../core/types.js';

export interface JsonReporterOptions {
  minify?: boolean;
  includePackFiles?: boolean;
  includeLocalRootPath?: boolean;
}

/** Serialize a ScanReport to versioned JSON (omitting local machine paths by default). */
export function renderJsonReport(report: ScanReport, options: JsonReporterOptions = {}): string {
  const payload = {
    ...report,
    rootDir: options.includeLocalRootPath ? report.rootDir : '.',
    packFiles: options.includePackFiles ? report.packFiles : undefined,
  };
  return options.minify ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
}

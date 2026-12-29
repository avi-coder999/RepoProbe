export type LogLevel = 'quiet' | 'normal' | 'verbose';

export interface Logger {
  level: LogLevel;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
}

/** Create a lightweight logger writing diagnostics to stderr so stdout stays pipe-safe. */
export function createLogger(level: LogLevel = 'normal'): Logger {
  return {
    level,
    info(message: string) {
      if (level !== 'quiet') {
        process.stderr.write(`${message}\n`);
      }
    },
    warn(message: string) {
      if (level !== 'quiet') {
        process.stderr.write(`[warn] ${message}\n`);
      }
    },
    error(message: string) {
      process.stderr.write(`[error] ${message}\n`);
    },
    debug(message: string) {
      if (level === 'verbose') {
        process.stderr.write(`[debug] ${message}\n`);
      }
    },
  };
}

export interface HeavyPackageEntry {
  name: string;
  estimatedGzipKb: number;
  alternative: string;
  reason: string;
}

export const HEAVY_NPM_PACKAGES: Record<string, HeavyPackageEntry> = {
  moment: {
    name: 'moment',
    estimatedGzipKb: 72,
    alternative: 'dayjs (2 KB) or date-fns (tree-shakable) or native Intl/Temporal',
    reason: 'Moment.js is in maintenance mode and bundles all locales unless carefully pruned.',
  },
  lodash: {
    name: 'lodash',
    estimatedGzipKb: 25,
    alternative: 'native ES2022+ array/object helpers or lodash-es (tree-shakable)',
    reason: 'Full CommonJS lodash prevents tree-shaking and inflates browser bundles.',
  },
  underscore: {
    name: 'underscore',
    estimatedGzipKb: 16,
    alternative: 'native ES2022+ built-ins',
    reason: 'Most utility functions are built into modern JavaScript runtimes.',
  },
  bluebird: {
    name: 'bluebird',
    estimatedGzipKb: 18,
    alternative: 'native Promise / Promise.allSettled',
    reason: 'Native V8 promises are fast and require zero runtime bytes.',
  },
  jquery: {
    name: 'jquery',
    estimatedGzipKb: 30,
    alternative: 'native DOM APIs (querySelector, fetch, classList)',
    reason: 'Modern browsers natively support DOM manipulation and fetch without jQuery.',
  },
  request: {
    name: 'request',
    estimatedGzipKb: 95,
    alternative: 'native fetch() (Node 18+) or undici',
    reason: 'Deprecated since 2020 with a massive transitive dependency tree.',
  },
  'request-promise': {
    name: 'request-promise',
    estimatedGzipKb: 110,
    alternative: 'native fetch() (Node 18+) or undici',
    reason: 'Depends on deprecated `request` package with heavy transitive bloat.',
  },
  'node-fetch': {
    name: 'node-fetch',
    estimatedGzipKb: 14,
    alternative: 'native global fetch() built into Node.js 18+',
    reason: 'Redundant on Node.js 20+ where standard fetch is built in.',
  },
  axios: {
    name: 'axios',
    estimatedGzipKb: 13,
    alternative: 'native fetch() or ky (~3 KB) if interceptors/retries are needed',
    reason: 'Often replaceable with built-in fetch for simple REST calls.',
  },
  uuid: {
    name: 'uuid',
    estimatedGzipKb: 4,
    alternative: 'crypto.randomUUID() built into Node.js & modern browsers',
    reason: 'UUID v4 generation is native in Web Crypto and Node crypto modules.',
  },
  mkdirp: {
    name: 'mkdirp',
    estimatedGzipKb: 3,
    alternative: 'fs.mkdir(path, { recursive: true })',
    reason: 'Recursive directory creation has been built into Node.js since v10.12.',
  },
  rimraf: {
    name: 'rimraf',
    estimatedGzipKb: 6,
    alternative: 'fs.rm(path, { recursive: true, force: true })',
    reason: 'Recursive removal is built into Node.js since v14.14.',
  },
  'left-pad': {
    name: 'left-pad',
    estimatedGzipKb: 1,
    alternative: 'String.prototype.padStart()',
    reason: 'Trivial one-line built-in available in every modern JS runtime.',
  },
  isarray: {
    name: 'isarray',
    estimatedGzipKb: 1,
    alternative: 'Array.isArray()',
    reason: 'Legacy ES3 polyfill unnecessary on modern runtimes.',
  },
  'chart.js': {
    name: 'chart.js',
    estimatedGzipKb: 68,
    alternative: 'tree-shaken Chart.js controllers or uPlot (~16 KB)',
    reason: 'Full registerables bundle adds substantial client payload.',
  },
  'aws-sdk': {
    name: 'aws-sdk',
    estimatedGzipKb: 350,
    alternative: 'modular @aws-sdk/client-* v3 packages',
    reason: 'AWS SDK v2 is monolithic and in maintenance mode.',
  },
  firebase: {
    name: 'firebase',
    estimatedGzipKb: 180,
    alternative: 'modular firebase/app + feature sub-imports',
    reason: 'Verify modular tree-shaken imports are used rather than compat bundles.',
  },
  'highlight.js': {
    name: 'highlight.js',
    estimatedGzipKb: 45,
    alternative: 'register only needed languages or use shiki at build time',
    reason: 'Importing the default bundle ships dozens of unused language grammars.',
  },
  chalk: {
    name: 'chalk',
    estimatedGzipKb: 4,
    alternative: 'picocolors (0.3 KB) or util.styleText (Node 20.12+)',
    reason: 'Lightweight CLI alternative cuts install footprint significantly.',
  },
};

export interface DuplicateGroupDef {
  purpose: string;
  packages: string[];
  recommendation: string;
}

export const DUPLICATE_PACKAGE_GROUPS: DuplicateGroupDef[] = [
  {
    purpose: 'Date / time manipulation',
    packages: ['moment', 'dayjs', 'date-fns', 'luxon'],
    recommendation: 'Standardize on a single date library (prefer dayjs or date-fns).',
  },
  {
    purpose: 'Utility helpers',
    packages: ['lodash', 'lodash-es', 'underscore', 'ramda', 'radash'],
    recommendation:
      'Consolidate utility libraries or replace simple helpers with native ES methods.',
  },
  {
    purpose: 'HTTP clients',
    packages: ['axios', 'node-fetch', 'got', 'superagent', 'request', 'ky', 'undici'],
    recommendation: 'Pick one HTTP client (prefer native fetch where possible).',
  },
  {
    purpose: 'Unit test runners',
    packages: ['jest', 'vitest', 'mocha', 'ava'],
    recommendation: 'Standardize on a single test runner to speed up CI and reduce maintenance.',
  },
  {
    purpose: 'Schema validation',
    packages: ['zod', 'yup', 'joi', 'ajv', 'valibot'],
    recommendation: 'Avoid shipping multiple runtime validators in the same codebase.',
  },
  {
    purpose: 'CLI argument parsers',
    packages: ['commander', 'yargs', 'minimist', 'cac', 'meow', 'caporal'],
    recommendation: 'Standardize on one CLI parser (or built-in node:util parseArgs).',
  },
  {
    purpose: 'Terminal styling',
    packages: ['chalk', 'picocolors', 'colorette', 'colors', 'kleur'],
    recommendation: 'Consolidate onto a single tiny ANSI helper.',
  },
];

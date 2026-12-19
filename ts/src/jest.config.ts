import { Config } from 'jest';

// dependencies that are published only as ES modules
const ESM_ONLY = ['google-ads-api', 'stream-json', 'stream-chain'];

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // gets the live Shopify suites their token for the run; does nothing without their credentials
  globalSetup: '<rootDir>/tests/global-setup.ts',
  maxWorkers: '50%',
  coverageReporters: ['json-summary', 'text', 'lcov'],
  testTimeout: 60000,
  moduleFileExtensions: ['ts', 'js', 'json', 'node'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
    '^core/(.*)$': '<rootDir>/core/$1',
    '^global/(.*)$': '<rootDir>/global/$1',
    '^src/(.*)$': '<rootDir>/$1',
    '^i18n/(.*)$': '<rootDir>/i18n/$1',
  },
  transform: {
    // Point ts-jest at tsconfig.jest.json (isolatedModules: true) so each worker
    // transpiles instead of type-checking. `yarn build:test` still type-checks the
    // project, so nothing is lost — but workers no longer hold a TS program in memory.
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.jest.json' }],
    // ES-module-only dependencies: Jest can require() an ES module itself only on Node 24.9 and later, and the
    // catalogue package is also tested on Node 22, where they are compiled to CommonJS (useESM keeps them ES modules
    // where Jest loads them as such)
    [`/node_modules/(${ESM_ONLY.join('|')})/.+\\.js$`]: [
      'ts-jest',
      { tsconfig: '<rootDir>/../tsconfig.jest-esm.json', useESM: true },
    ],
  },
  testMatch: ['<rootDir>/**/*.(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.skip\\.ts$'],
  transformIgnorePatterns: [`<rootDir>/../node_modules/(?!@octokit|(${ESM_ONLY.join('|')})/)`],
};

export default config;

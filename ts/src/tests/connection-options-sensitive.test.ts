/* Copyright (C) 2026 Qore Technologies, s.r.o. */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { ActionsCatalogue } from '../ActionsCatalogue';

interface IConnOptionMeta {
  display_name?: string;
  short_desc?: string;
  desc?: string;
  sensitive?: boolean;
}

/**
 * Short credential word tokens matched on word boundaries (`_`, `-`, camelCase).
 */
const CREDENTIAL_NAME_WORDS = new Set([
  'key',
  'pwd',
  'pass',
  'dsn',
  'cookie',
  'session',
  'jwt',
  'bearer',
  'auth',
  'authorization',
  'pat',
]);

/**
 * Longer credential stems matched as substrings of the lowercased option name so
 * single-word lowercase compounds (e.g. `apitoken`, `bottoken`, `apisecret`,
 * `webhooksecret`, `signingsecret`, `consumersecret`, `secretaccesskey`,
 * `sessiontoken`, `accesskey`, `hmackey`, `apikey`, `privatekey`) are covered as a class.
 */
const CREDENTIAL_SUBSTRING_STEMS = [
  'token',
  'secret',
  'passw',
  'passphrase',
  'passcode',
  'credential',
  'apikey',
  'accesskey',
  'privatekey',
  'signingkey',
  'hmackey',
];

/**
 * Splits an option name into lowercase word tokens on `_`, `-`, and camelCase boundaries.
 * Examples: `apiKey` -> `['api', 'key']`, `consumer_key` -> `['consumer', 'key']`,
 * `oauth2_client_secret` -> `['oauth2', 'client', 'secret']`.
 */
const splitOptionNameWords = (optionName: string): string[] =>
  optionName
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .split(/[_\-\s]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);

/**
 * Connection options whose name matches the credential heuristic even though the
 * value itself is not a secret. Every entry is verified to exist and still match
 * the heuristic so stale entries are caught.
 *
 * Note: short words like `auth`, `authorization`, `pass`, and `pat` in
 * `CREDENTIAL_NAME_WORDS` (e.g. `auth_url`, `auth_type`, `basic_auth`, `pass_through`)
 * and substring stems in `CREDENTIAL_SUBSTRING_STEMS` (e.g. `max_tokens`, `tokenizer`,
 * `token_type`, `oauth2_token_url`) can match non-secret metadata options if added later;
 * any such non-secret option should be added here with a justification.
 */
const NON_CREDENTIAL_ALLOWLIST: Record<string, string> = {
  'NetSuite:oauth2_token_url': 'OAuth2 token endpoint URL, not a credential',
};

/**
 * Unregistered directories under `ts/src/apps/*` that are helper-only (no app `index.ts`
 * and no connection options). Any other unregistered directory without discovered options
 * fails the test loudly so new option files/exports are never silently skipped.
 */
const UNREGISTERED_NO_OPTIONS_DIRS = new Set(['google-drive']);

const looksLikeCredentialOption = (optionName: string): string | null => {
  const lower = optionName.toLowerCase();
  for (const stem of CREDENTIAL_SUBSTRING_STEMS) {
    if (lower.includes(stem)) {
      return `option name "${optionName}" contains credential stem "${stem}"`;
    }
  }
  const words = splitOptionNameWords(optionName);
  for (const word of words) {
    if (CREDENTIAL_NAME_WORDS.has(word)) {
      return `option name "${optionName}" contains credential word "${word}"`;
    }
  }
  for (let i = 0; i + 1 < words.length; ++i) {
    if (words[i] === 'connection' && words[i + 1] === 'string') {
      return `option name "${optionName}" matches "connection_string"`;
    }
  }
  return null;
};

const findUnmarkedSensitiveOptions = (
  apps: Array<{ name: string; options: Record<string, IConnOptionMeta> }>,
  allowlist: Record<string, string> = NON_CREDENTIAL_ALLOWLIST
): { violations: string[]; staleAllowlistEntries: string[] } => {
  const violations: string[] = [];
  const seenAllowlistKeys = new Set<string>();

  for (const app of apps) {
    for (const [optionName, opt] of Object.entries(app.options)) {
      const key = `${app.name}:${optionName}`;
      const reason = looksLikeCredentialOption(optionName);
      if (!reason) {
        continue;
      }
      if (opt.sensitive === true) {
        continue;
      }
      if (key in allowlist) {
        seenAllowlistKeys.add(key);
        continue;
      }
      violations.push(`${key} (${reason})`);
    }
  }

  const staleAllowlistEntries = Object.keys(allowlist).filter((key) => !seenAllowlistKeys.has(key));

  return { violations, staleAllowlistEntries };
};

/**
 * Generically discovers connection options declared in any app directory under `ts/src/apps/*`
 * that is not registered in ActionsCatalogue (for example, Claude or future work-in-progress apps).
 * Also reports any unregistered app directory that yielded no discovered options so new conventions
 * are not silently skipped.
 */
const discoverUnregisteredAppOptions = (
  registeredNames: Set<string>,
  appsDir: string = path.join(__dirname, '../apps')
): {
  discovered: Array<{ name: string; options: Record<string, IConnOptionMeta> }>;
  undiscoveredDirs: string[];
  partialDiscoveryDirs: string[];
} => {
  const registeredNormalized = new Set(
    Array.from(registeredNames).map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const discovered: Array<{ name: string; options: Record<string, IConnOptionMeta> }> = [];
  const undiscoveredDirs: string[] = [];
  const partialDiscoveryDirs: string[] = [];

  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dirNorm = entry.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (registeredNormalized.has(dirNorm)) {
      continue;
    }

    const candidateFiles = ['conn-options.ts', 'connection-options.ts', 'constants.ts'];
    let appName: string | undefined;
    let connOptions: Record<string, IConnOptionMeta> | undefined;

    for (const fname of candidateFiles) {
      const fullPath = path.join(appsDir, entry.name, fname);
      if (!fs.existsSync(fullPath)) {
        continue;
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(fullPath) as Record<string, unknown>;
      for (const [exportName, exportVal] of Object.entries(mod)) {
        if (!appName && /_APP_NAME$/.test(exportName) && typeof exportVal === 'string') {
          appName = exportVal;
        }
        if (
          /_CONN_OPTIONS$/.test(exportName) &&
          exportVal &&
          typeof exportVal === 'object' &&
          !Array.isArray(exportVal)
        ) {
          connOptions = {
            ...(connOptions ?? {}),
            ...(exportVal as Record<string, IConnOptionMeta>),
          };
        }
      }
    }

    if (appName && registeredNames.has(appName)) {
      continue;
    }

    // Check index.ts for inline/local *_CONN_OPTIONS, inline rest_modifiers.options objects,
    // or local option constants referenced by rest_modifiers.options so options defined in
    // index.ts are never silently missed
    const indexPath = path.join(appsDir, entry.name, 'index.ts');
    if (fs.existsSync(indexPath)) {
      const indexSrc = fs.readFileSync(indexPath, 'utf8');
      const hasLocalConnOptions = /\b(?:const|let|var)\s+[A-Z0-9_]+_CONN_OPTIONS\b/.test(indexSrc);
      const hasInlineRestModOptions = /\brest_modifiers\s*:\s*\{[\s\S]*?\boptions\s*:\s*\{/.test(
        indexSrc
      );
      const restModOptsRef = indexSrc.match(
        /\brest_modifiers\s*:\s*\{[\s\S]*?\boptions\s*:\s*([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      const hasLocalRestModConst =
        Boolean(restModOptsRef) &&
        new RegExp(`\\b(?:const|let|var)\\s+${restModOptsRef![1]}\\b`).test(indexSrc);
      if (hasLocalConnOptions || hasInlineRestModOptions || hasLocalRestModConst) {
        partialDiscoveryDirs.push(entry.name);
      }
    }

    if (connOptions && Object.keys(connOptions).length > 0) {
      const resolvedName = appName ?? entry.name;
      discovered.push({ name: resolvedName, options: connOptions });
    } else if (!UNREGISTERED_NO_OPTIONS_DIRS.has(entry.name)) {
      undiscoveredDirs.push(entry.name);
    }
  }

  return { discovered, undiscoveredDirs, partialDiscoveryDirs };
};

describe('Connection option sensitive flags', () => {
  const catalogue = new ActionsCatalogue();
  catalogue.initializeCatalogue();
  catalogue.loadAllNewApps();

  const allAppsWithOptions: Array<{ name: string; options: Record<string, IConnOptionMeta> }> = [];
  const optionsByApp = new Map<string, Record<string, IConnOptionMeta>>();

  for (const app of [...Object.values(catalogue.apps), ...Object.values(catalogue.existingApps)]) {
    const options =
      'rest_modifiers' in app && app.rest_modifiers?.options
        ? (app.rest_modifiers.options as Record<string, IConnOptionMeta>)
        : {};
    allAppsWithOptions.push({ name: app.name, options });
    optionsByApp.set(app.name, options);
  }

  // Generically scan unregistered apps under ts/src/apps/* so future unregistered apps are covered too
  const {
    discovered: unregisteredApps,
    undiscoveredDirs,
    partialDiscoveryDirs,
  } = discoverUnregisteredAppOptions(new Set(optionsByApp.keys()));
  for (const unregistered of unregisteredApps) {
    allAppsWithOptions.push(unregistered);
    optionsByApp.set(unregistered.name, unregistered.options);
  }

  it('marks every credential connection option across all apps as sensitive: true', () => {
    expect(allAppsWithOptions.length).toBeGreaterThan(50);
    // Sanity check: generic unregistered scan must discover Claude and must not silently skip any app dir
    expect(optionsByApp.has('Claude')).toBe(true);
    expect(undiscoveredDirs).toEqual([]);
    expect(partialDiscoveryDirs).toEqual([]);

    const { violations, staleAllowlistEntries } = findUnmarkedSensitiveOptions(allAppsWithOptions);

    expect(violations).toEqual([]);
    expect(staleAllowlistEntries).toEqual([]);
  });

  it('explicitly marks known credential connection options as sensitive: true', () => {
    // Note: because the generic heuristic inspects option names only (not prose descriptions),
    // 4 of these 32 options with non-credential names (Craft:url, Odoo:ping_body, Pushover:user,
    // Slack:authed_user) are enforced exclusively by this fixed list.
    const expectedSensitive: Array<[string, string]> = [
      ['ActiveCampaign', 'token'],
      ['Baserow', 'token'],
      ['BigMl', 'token'],
      ['Brevo', 'token'],
      ['BrowseAi', 'api_key'],
      ['Claude', 'token'],
      ['Contentful', 'token'],
      ['Craft', 'token'],
      ['Craft', 'url'],
      ['Freshdesk', 'apiKey'],
      ['Freshdesk', 'token'],
      ['GoogleAds', 'developer_token'],
      ['Mautic', 'password'],
      ['Messenger360', 'token'],
      ['NocoDB', 'token'],
      ['Odoo', 'api_key'],
      ['Odoo', 'password'],
      ['Odoo', 'ping_body'],
      ['OpenRouter', 'token'],
      ['OpenWeatherMap', 'token'],
      ['PayPal', 'oauth2_client_secret'],
      ['Pushover', 'token'],
      ['Pushover', 'user'],
      ['SeaTable', 'token'],
      ['SendGrid', 'token'],
      ['Sentry', 'token'],
      ['Serenity', 'token'],
      ['Slack', 'authed_user'],
      ['Supabase', 'token'],
      ['Telegram', 'token'],
      ['Trello', 'key'],
      ['Twilio', 'password'],
    ];

    for (const [appName, optionName] of expectedSensitive) {
      const appOpts = optionsByApp.get(appName);
      expect(appOpts).toBeDefined();
      expect(appOpts?.[optionName]).toBeDefined();
      expect(appOpts?.[optionName]?.sensitive).toBe(true);
    }
  });

  it('detects unmarked credential options by name/stem, ignores non-secret descriptions, and validates allowlists', () => {
    const sample = [
      {
        name: 'SyntheticApp',
        options: {
          apiKey: { display_name: 'API Key' },
          consumer_key: { display_name: 'Consumer key' },
          signing_key: { display_name: 'Signing key' },
          pwd: { display_name: 'Password' },
          pass: { display_name: 'Pass' },
          passphrase: { display_name: 'Passphrase' },
          passcode: { display_name: 'Passcode' },
          password: { display_name: 'Password' },
          passwd: { display_name: 'Passwd' },
          credential: { display_name: 'Credential' },
          dsn: { display_name: 'DSN' },
          cookie: { display_name: 'Cookie' },
          session: { display_name: 'Session' },
          jwt: { display_name: 'JWT' },
          bearer: { display_name: 'Bearer' },
          auth: { display_name: 'Auth' },
          authorization: { display_name: 'Authorization' },
          pat: { display_name: 'Personal Access Token' },
          connection_string: { display_name: 'Connection String' },
          apikey: { display_name: 'API Key' },
          accesskey: { display_name: 'Access Key' },
          privatekey: { display_name: 'Private Key' },
          signingkey: { display_name: 'Signing Key' },
          secretkey: { display_name: 'Secret Key' },
          hmackey: { display_name: 'HMAC Key' },
          apitoken: { display_name: 'API Token' },
          bottoken: { display_name: 'Bot Token' },
          accesstoken: { display_name: 'Access Token' },
          authtoken: { display_name: 'Auth Token' },
          refreshtoken: { display_name: 'Refresh Token' },
          sessiontoken: { display_name: 'Session Token' },
          apisecret: { display_name: 'API Secret' },
          webhooksecret: { display_name: 'Webhook Secret' },
          signingsecret: { display_name: 'Signing Secret' },
          consumersecret: { display_name: 'Consumer Secret' },
          clientsecret: { display_name: 'Client Secret' },
          secretaccesskey: { display_name: 'Secret Access Key' },
          oauth2_client_secret: { display_name: 'Client secret' },
          token: { display_name: 'Token', sensitive: true },
          username: { desc: 'Admin username used with password when 2FA is off' },
          oauth2_token_url: { display_name: 'Token URL' },
          region: { display_name: 'Region' },
        },
      },
    ];

    const result = findUnmarkedSensitiveOptions(sample, {
      'SyntheticApp:oauth2_token_url': 'Endpoint URL, not a secret',
      'SyntheticApp:nonexistent_option': 'Stale entry',
    });

    const flagged = result.violations.map((v) => v.split(' ')[0]);
    expect(flagged).toEqual([
      'SyntheticApp:apiKey',
      'SyntheticApp:consumer_key',
      'SyntheticApp:signing_key',
      'SyntheticApp:pwd',
      'SyntheticApp:pass',
      'SyntheticApp:passphrase',
      'SyntheticApp:passcode',
      'SyntheticApp:password',
      'SyntheticApp:passwd',
      'SyntheticApp:credential',
      'SyntheticApp:dsn',
      'SyntheticApp:cookie',
      'SyntheticApp:session',
      'SyntheticApp:jwt',
      'SyntheticApp:bearer',
      'SyntheticApp:auth',
      'SyntheticApp:authorization',
      'SyntheticApp:pat',
      'SyntheticApp:connection_string',
      'SyntheticApp:apikey',
      'SyntheticApp:accesskey',
      'SyntheticApp:privatekey',
      'SyntheticApp:signingkey',
      'SyntheticApp:secretkey',
      'SyntheticApp:hmackey',
      'SyntheticApp:apitoken',
      'SyntheticApp:bottoken',
      'SyntheticApp:accesstoken',
      'SyntheticApp:authtoken',
      'SyntheticApp:refreshtoken',
      'SyntheticApp:sessiontoken',
      'SyntheticApp:apisecret',
      'SyntheticApp:webhooksecret',
      'SyntheticApp:signingsecret',
      'SyntheticApp:consumersecret',
      'SyntheticApp:clientsecret',
      'SyntheticApp:secretaccesskey',
      'SyntheticApp:oauth2_client_secret',
    ]);
    expect(result.staleAllowlistEntries).toEqual(['SyntheticApp:nonexistent_option']);
  });

  it('fails loudly on undiscovered dirs, discovers connection-options.ts, and flags partial index.ts discovery', () => {
    const tmpAppsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v8-sensitive-discovery-'));
    try {
      // 1. Undiscovered dir (no conn-options/connection-options/constants exports)
      fs.mkdirSync(path.join(tmpAppsDir, 'mystery-app'));
      fs.writeFileSync(path.join(tmpAppsDir, 'mystery-app', 'other.ts'), 'export const X = 1;\n');

      // 2. connection-options.ts candidate file
      fs.mkdirSync(path.join(tmpAppsDir, 'conn-opts-app'));
      fs.writeFileSync(
        path.join(tmpAppsDir, 'conn-opts-app', 'connection-options.ts'),
        'export const CONN_OPTS_APP_NAME = "ConnOptsApp";\nexport const CONN_OPTS_CONN_OPTIONS = { token: { sensitive: true } };\n'
      );

      // 3. Partial discovery: local *_CONN_OPTIONS in index.ts
      fs.mkdirSync(path.join(tmpAppsDir, 'split-app'));
      fs.writeFileSync(
        path.join(tmpAppsDir, 'split-app', 'constants.ts'),
        'export const SPLIT_APP_NAME = "SplitApp";\nexport const SPLIT_CONN_OPTIONS = { region: {} };\n'
      );
      fs.writeFileSync(
        path.join(tmpAppsDir, 'split-app', 'index.ts'),
        'const EXTRA_CONN_OPTIONS = { secret: {} };\nexport default EXTRA_CONN_OPTIONS;\n'
      );

      // 4. Partial discovery: inline rest_modifiers.options object in index.ts
      fs.mkdirSync(path.join(tmpAppsDir, 'inline-opts-app'));
      fs.writeFileSync(
        path.join(tmpAppsDir, 'inline-opts-app', 'constants.ts'),
        'export const INLINE_APP_NAME = "InlineApp";\nexport const INLINE_CONN_OPTIONS = { region: {} };\n'
      );
      fs.writeFileSync(
        path.join(tmpAppsDir, 'inline-opts-app', 'index.ts'),
        'export default { rest_modifiers: { options: { api_token: {} } } };\n'
      );

      // 5. Partial discovery: arbitrary local const referenced by rest_modifiers.options in index.ts
      fs.mkdirSync(path.join(tmpAppsDir, 'local-const-app'));
      fs.writeFileSync(
        path.join(tmpAppsDir, 'local-const-app', 'constants.ts'),
        'export const LOCAL_APP_NAME = "LocalApp";\nexport const LOCAL_CONN_OPTIONS = { region: {} };\n'
      );
      fs.writeFileSync(
        path.join(tmpAppsDir, 'local-const-app', 'index.ts'),
        'const OPTIONS = { api_token: {} };\nexport default { rest_modifiers: { options: OPTIONS } };\n'
      );

      // 6. Clean unregistered app importing *_CONN_OPTIONS from constants.ts (must NOT be flagged)
      fs.mkdirSync(path.join(tmpAppsDir, 'clean-imported-app'));
      fs.writeFileSync(
        path.join(tmpAppsDir, 'clean-imported-app', 'constants.ts'),
        'export const CLEAN_APP_NAME = "CleanApp";\nexport const CLEAN_CONN_OPTIONS = { token: { sensitive: true } };\n'
      );
      fs.writeFileSync(
        path.join(tmpAppsDir, 'clean-imported-app', 'index.ts'),
        'import { CLEAN_CONN_OPTIONS } from "./constants";\nexport default { rest_modifiers: { options: CLEAN_CONN_OPTIONS } };\n'
      );

      const res = discoverUnregisteredAppOptions(new Set(), tmpAppsDir);
      expect(res.undiscoveredDirs).toEqual(['mystery-app']);
      expect(res.discovered.map((d) => d.name).sort()).toEqual([
        'CleanApp',
        'ConnOptsApp',
        'InlineApp',
        'LocalApp',
        'SplitApp',
      ]);
      expect(res.partialDiscoveryDirs.sort()).toEqual([
        'inline-opts-app',
        'local-const-app',
        'split-app',
      ]);
    } finally {
      fs.rmSync(tmpAppsDir, { recursive: true, force: true });
    }
  });
});

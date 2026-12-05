/* Copyright (C) 2026 Qore Technologies, s.r.o. */

import fs from 'fs';
import path from 'path';
import { ActionsCatalogue } from '../ActionsCatalogue';

interface IConnOptionMeta {
  display_name?: string;
  short_desc?: string;
  desc?: string;
  sensitive?: boolean;
}

const CREDENTIAL_NAME_WORDS = new Set([
  'key',
  'token',
  'secret',
  'password',
  'passwd',
  'pwd',
  'pass',
  'passphrase',
  'passcode',
  'credential',
  'credentials',
  'dsn',
  'cookie',
  'session',
  'jwt',
  'bearer',
  'auth',
  'authorization',
  'pat',
  'apikey',
  'accesstoken',
  'authtoken',
  'refreshtoken',
  'clientsecret',
  'privatekey',
  'signingkey',
  'secretkey',
]);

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
  registeredNames: Set<string>
): {
  discovered: Array<{ name: string; options: Record<string, IConnOptionMeta> }>;
  undiscoveredDirs: string[];
} => {
  const appsDir = path.join(__dirname, '../apps');
  const registeredNormalized = new Set(
    Array.from(registeredNames).map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const discovered: Array<{ name: string; options: Record<string, IConnOptionMeta> }> = [];
  const undiscoveredDirs: string[] = [];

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

    if (connOptions && Object.keys(connOptions).length > 0) {
      const resolvedName = appName ?? entry.name;
      discovered.push({ name: resolvedName, options: connOptions });
    } else if (!UNREGISTERED_NO_OPTIONS_DIRS.has(entry.name)) {
      undiscoveredDirs.push(entry.name);
    }
  }

  return { discovered, undiscoveredDirs };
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
  const { discovered: unregisteredApps, undiscoveredDirs } = discoverUnregisteredAppOptions(
    new Set(optionsByApp.keys())
  );
  for (const unregistered of unregisteredApps) {
    allAppsWithOptions.push(unregistered);
    optionsByApp.set(unregistered.name, unregistered.options);
  }

  it('marks every credential connection option across all apps as sensitive: true', () => {
    expect(allAppsWithOptions.length).toBeGreaterThan(50);
    // Sanity check: generic unregistered scan must discover Claude and must not silently skip any app dir
    expect(optionsByApp.has('Claude')).toBe(true);
    expect(undiscoveredDirs).toEqual([]);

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

  it('detects unmarked credential options by name, ignores non-secret descriptions, and validates allowlists', () => {
    const sample = [
      {
        name: 'SyntheticApp',
        options: {
          apiKey: { display_name: 'API Key' },
          consumer_key: { display_name: 'Consumer key' },
          signing_key: { display_name: 'Signing key' },
          pwd: { display_name: 'Password' },
          passcode: { display_name: 'Passcode' },
          cookie: { display_name: 'Cookie' },
          session: { display_name: 'Session' },
          apikey: { display_name: 'API Key' },
          accesstoken: { display_name: 'Access Token' },
          clientsecret: { display_name: 'Client Secret' },
          privatekey: { display_name: 'Private Key' },
          auth: { display_name: 'Auth' },
          authorization: { display_name: 'Authorization' },
          pass: { display_name: 'Pass' },
          pat: { display_name: 'Personal Access Token' },
          jwt: { display_name: 'JWT' },
          bearer: { display_name: 'Bearer' },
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
      'SyntheticApp:passcode',
      'SyntheticApp:cookie',
      'SyntheticApp:session',
      'SyntheticApp:apikey',
      'SyntheticApp:accesstoken',
      'SyntheticApp:clientsecret',
      'SyntheticApp:privatekey',
      'SyntheticApp:auth',
      'SyntheticApp:authorization',
      'SyntheticApp:pass',
      'SyntheticApp:pat',
      'SyntheticApp:jwt',
      'SyntheticApp:bearer',
      'SyntheticApp:oauth2_client_secret',
    ]);
    expect(result.staleAllowlistEntries).toEqual(['SyntheticApp:nonexistent_option']);
  });
});

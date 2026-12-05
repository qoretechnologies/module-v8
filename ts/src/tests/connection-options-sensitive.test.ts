/* Copyright (C) 2026 Qore Technologies, s.r.o. */

import { ActionsCatalogue } from '../ActionsCatalogue';
import { CLAUDE_APP_NAME, CLAUDE_CONN_OPTIONS } from '../apps/claude/constants';

interface IConnOptionMeta {
  display_name?: string;
  short_desc?: string;
  desc?: string;
  sensitive?: boolean;
}

const CREDENTIAL_NAME_PATTERN =
  /api_?key|token|secret|password|passwd|private_?key|access_?key|auth_?key|credential|dsn|connection_?string|^key$/i;

const CREDENTIAL_TEXT_PATTERN =
  /\b(api\s*key|access\s*token|auth(?:entication)?\s*token|bot\s*token|user\s*token|bearer\s*token|client\s*secret|secret\s*key|private\s*key|password|passphrase)\b/i;

/**
 * Connection options whose name or description matches the credential heuristic
 * even though the value itself is not a secret. Every entry is verified to exist
 * and still match the heuristic so stale entries are caught.
 */
const NON_CREDENTIAL_ALLOWLIST: Record<string, string> = {
  'NetSuite:oauth2_token_url': 'OAuth2 token endpoint URL, not a credential',
  'Odoo:database': 'Odoo database name; description mentions password login',
  'Odoo:username': 'Odoo username or email; description mentions password login',
};

export const looksLikeCredentialOption = (
  optionName: string,
  opt: IConnOptionMeta
): string | null => {
  if (CREDENTIAL_NAME_PATTERN.test(optionName)) {
    return `option name "${optionName}" matches credential pattern`;
  }
  const text = [opt.display_name, opt.short_desc, opt.desc].filter(Boolean).join(' ');
  const textMatch = text.match(CREDENTIAL_TEXT_PATTERN);
  if (textMatch) {
    return `option description mentions "${textMatch[0]}"`;
  }
  return null;
};

export const findUnmarkedSensitiveOptions = (
  apps: Array<{ name: string; options: Record<string, IConnOptionMeta> }>,
  allowlist: Record<string, string> = NON_CREDENTIAL_ALLOWLIST
): { violations: string[]; staleAllowlistEntries: string[] } => {
  const violations: string[] = [];
  const seenAllowlistKeys = new Set<string>();

  for (const app of apps) {
    for (const [optionName, opt] of Object.entries(app.options)) {
      const key = `${app.name}:${optionName}`;
      const reason = looksLikeCredentialOption(optionName, opt);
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

  // Also include unregistered app constants so they stay covered if/when registered
  if (!optionsByApp.has(CLAUDE_APP_NAME)) {
    const claudeOpts = CLAUDE_CONN_OPTIONS as Record<string, IConnOptionMeta>;
    allAppsWithOptions.push({ name: CLAUDE_APP_NAME, options: claudeOpts });
    optionsByApp.set(CLAUDE_APP_NAME, claudeOpts);
  }

  it('marks every credential connection option across all apps as sensitive: true', () => {
    expect(allAppsWithOptions.length).toBeGreaterThan(50);

    const { violations, staleAllowlistEntries } = findUnmarkedSensitiveOptions(allAppsWithOptions);

    expect(violations).toEqual([]);
    expect(staleAllowlistEntries).toEqual([]);
  });

  it('explicitly marks known credential connection options as sensitive: true', () => {
    const expectedSensitive: Array<[string, string]> = [
      ['ActiveCampaign', 'token'],
      ['Baserow', 'token'],
      ['BigMl', 'token'],
      ['Brevo', 'token'],
      ['BrowseAi', 'api_key'],
      ['Claude', 'token'],
      ['Contentful', 'token'],
      ['Craft', 'token'],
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

  it('detects unmarked credential options and respects allowlists', () => {
    const sample = [
      {
        name: 'SyntheticApp',
        options: {
          apiKey: { display_name: 'API Key', short_desc: 'Account key' },
          token: { display_name: 'Token', sensitive: true },
          oauth2_client_secret: { display_name: 'Client secret' },
          user_session: { short_desc: 'Contains the user token from OAuth' },
          oauth2_token_url: { display_name: 'Token URL' },
          region: { display_name: 'Region', short_desc: 'Deployment region' },
        },
      },
    ];

    const result = findUnmarkedSensitiveOptions(sample, {
      'SyntheticApp:oauth2_token_url': 'Endpoint URL, not a secret',
      'SyntheticApp:nonexistent_option': 'Stale entry',
    });

    expect(result.violations).toHaveLength(3);
    expect(result.violations[0]).toContain('SyntheticApp:apiKey');
    expect(result.violations[1]).toContain('SyntheticApp:oauth2_client_secret');
    expect(result.violations[2]).toContain('SyntheticApp:user_session');
    expect(result.staleAllowlistEntries).toEqual(['SyntheticApp:nonexistent_option']);
  });
});

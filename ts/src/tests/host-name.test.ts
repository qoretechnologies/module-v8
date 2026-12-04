// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { getHostNamePart, getHostNameUrl } from '../global/helpers/host-name';
import { getFreshdeskBaseUrl } from '../apps/freshdesk/base-url';
import { getSupabaseBaseUrl } from '../apps/supabase/base-url';
import { getZendeskBaseUrl } from '../apps/zendesk/base-url';
import netsuiteApp from '../apps/netsuite';

const refused = (option: string, suffix: string) =>
  new RegExp(
    `connection option "${option}" has the value .*, which is not a host name; enter the name alone ` +
      `\\(for example "mystore"\\) or the complete host name \\(for example "mystore${suffix.replace(/\./g, '\\.')}"\\)`
  );

describe('host names of connection options', () => {
  it.each([
    ['acme', 'acme'],
    ['acme.zendesk.com', 'acme'],
    ['ACME.Zendesk.COM', 'ACME'],
    ['https://acme.zendesk.com', 'acme'],
    ['https://acme.zendesk.com//', 'acme'],
    ['  acme  ', 'acme'],
    ['acme.eu', 'acme.eu'],
    ['acme.eu.zendesk.com', 'acme.eu'],
  ])('takes %j as the host name part %j', (value, part) => {
    expect(getHostNamePart('subdomain', value, '.zendesk.com')).toBe(part);
    expect(getHostNameUrl('subdomain', value, '.zendesk.com')).toBe(`https://${part}.zendesk.com`);
  });

  it.each([
    [''],
    ['.zendesk.com'],
    ['evil.example/x?'],
    ['evil.example#'],
    ['user@evil.example'],
    ['acme:443'],
    ['acme.zendesk.com/admin'],
    ['acme..eu'],
    ['-acme'],
    ['acme_eu'],
    ['acme\\evil'],
    ['ac%2eme'],
    [undefined],
    [null],
    [7],
  ])('refuses %j', (value) => {
    expect(() => getHostNamePart('subdomain', value, '.zendesk.com')).toThrow(
      refused('subdomain', '.zendesk.com')
    );
  });

  it('applies a stricter pattern after the host name rules', () => {
    expect(getHostNamePart('shop', 'acme.myshopify.com', '.myshopify.com', /^[a-z0-9-]+$/)).toBe(
      'acme'
    );
    expect(() => getHostNamePart('shop', 'acme.eu', '.myshopify.com', /^[a-z0-9-]+$/)).toThrow(
      refused('shop', '.myshopify.com')
    );
  });

  it('builds each app base URL from either form and refuses other hosts', () => {
    for (const [build, option, suffix] of [
      [getZendeskBaseUrl, 'subdomain', '.zendesk.com'],
      [getFreshdeskBaseUrl, 'subdomain', '.freshdesk.com'],
      [getSupabaseBaseUrl, 'projectId', '.supabase.co'],
    ] as const) {
      expect(build('acme')).toBe(`https://acme${suffix}`);
      expect(build(`https://acme${suffix}/`)).toBe(`https://acme${suffix}`);
      expect(() => build('evil.example/x?')).toThrow(refused(option, suffix));
    }
  });
});

describe('NetSuite account IDs', () => {
  const postAuth = (company: string) =>
    (netsuiteApp('en' as any).rest_modifiers as any).set_options_post_auth({
      conn_opts: { company },
    });

  it.each([
    ['1234567', '1234567'],
    ['1234567_SB1', '1234567-sb1'],
    ['1234567_sb2', '1234567-sb2'],
  ])(
    'converts the company %j to the account ID %j in every form NetSuite accepts',
    (company, account) => {
      const opts = postAuth(company);
      expect(opts.account_id).toBe(account);
      expect(opts.oauth2_token_url).toBe(
        `https://${account}.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token`
      );
    }
  );
});

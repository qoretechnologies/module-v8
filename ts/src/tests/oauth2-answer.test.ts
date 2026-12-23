// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import netsuiteApp from '../apps/netsuite';
import quickbooksApp from '../apps/quickbooks';
import slackApp from '../apps/slack';
import { setZohoCrmOptionsPostAuth, ZOHO_DATA_CENTERS } from '../apps/zohocrm/constants';
import { getOAuth2AnswerId, getOAuth2AnswerValue } from '../global/helpers/oauth2-answer';

type TValues = Record<string, unknown>;

describe('values of an OAuth2 answer', () => {
  it('are taken before the option of the same name', () => {
    const context = { conn_opts: { a: 'option', b: 'option' }, oauth2_answer: { a: 'answer' } };
    expect(getOAuth2AnswerValue(context, 'a')).toBe('answer');
    expect(getOAuth2AnswerValue(context, 'b')).toBe('option');
    expect(getOAuth2AnswerValue(context, 'c')).toBeUndefined();
    expect(getOAuth2AnswerValue(undefined, 'a')).toBeUndefined();
  });

  it('are IDs of the given form', () => {
    const id = (value: unknown) =>
      getOAuth2AnswerId({ oauth2_answer: { id: value } }, 'id', /^[0-9]+$/);
    expect(id('123')).toBe('123');
    expect(id(123)).toBe('123');
    expect(id('')).toBeUndefined();
    expect(id(null)).toBeUndefined();
    for (const value of ['12a', '1\n', ' 1', ['1'], { a: 1 }, true, 1.5]) {
      expect(() => id(value)).toThrow(
        /connection option "id" has the value .*, which is not an account ID/
      );
    }
  });
});

describe('Zoho CRM data centers', () => {
  const postAuth = (oauth2_answer: TValues, conn_opts: TValues = {}) =>
    (setZohoCrmOptionsPostAuth as any)({ conn_opts, oauth2_answer });

  it.each(Object.entries(ZOHO_DATA_CENTERS))('takes %s by its code and its domain', (code, dc) => {
    const expected = {
      url: `https://www.zohoapis.${dc.domain}`,
      oauth2_token_url: `${dc.accounts}/oauth/v2/token`,
      'accounts-server': dc.accounts,
      location: dc.domain,
    };
    expect(postAuth({ location: code, 'accounts-server': dc.accounts })).toEqual(expected);
    expect(postAuth({ location: dc.domain, 'accounts-server': `${dc.accounts}/` })).toEqual(
      expected
    );
  });

  it('gives the complete URLs', () => {
    expect(postAuth({ location: 'us', 'accounts-server': 'https://accounts.zoho.com' })).toEqual({
      url: 'https://www.zohoapis.com',
      oauth2_token_url: 'https://accounts.zoho.com/oauth/v2/token',
      'accounts-server': 'https://accounts.zoho.com',
      location: 'com',
    });
  });

  it('uses the options when the answer names none, as for a renewed token', () => {
    const conn_opts = { location: 'eu', 'accounts-server': 'https://accounts.zoho.eu' };
    expect(postAuth({ access_token: 'x' }, conn_opts).url).toBe('https://www.zohoapis.eu');
    expect(
      postAuth({ location: 'in', 'accounts-server': 'https://accounts.zoho.in' }, conn_opts).url
    ).toBe('https://www.zohoapis.in');
  });

  it.each([
    ['example.com'],
    ['eu/x'],
    ['eu.example.com'],
    ['eu@example.com'],
    ['EU'],
    ['constructor'],
    ['__proto__'],
    [''],
    [7],
    [['eu']],
    [undefined],
  ])('refuses the location %j', (location) => {
    expect(() => postAuth({ location, 'accounts-server': 'https://accounts.zoho.eu' })).toThrow(
      /connection option "location" has the value .*, which is not a data center of Zoho/
    );
  });

  it.each([
    ['https://accounts.example.com'],
    ['http://accounts.zoho.eu'],
    ['https://accounts.zoho.eu.example.com'],
    ['https://accounts.zoho.eu@example.com'],
    ['https://accounts.zoho.eu:444'],
    ['https://accounts.zoho.eu/x'],
    ['https://accounts.zoho.eu//'],
    ['https://accounts.zoho.eu?x'],
    ['https://accounts.zoho.eu\n'],
    ['https://accounts.zoho.com'],
    [['https://accounts.zoho.eu']],
    [undefined],
  ])('refuses the accounts server %j for the location "eu"', (server) => {
    expect(() => postAuth({ location: 'eu', 'accounts-server': server })).toThrow(
      /connection option "accounts-server" has the value .*, which is not the accounts server of the location/
    );
  });
});

describe('account IDs', () => {
  const app = (factory: any) => factory('en').rest_modifiers.set_options_post_auth;

  it.each([
    ['1234567', '1234567'],
    ['1234567_SB1', '1234567-sb1'],
    ['TSTDRV1234567', 'TSTDRV1234567'],
  ])('takes the NetSuite company %j', (company, account) => {
    const opts = app(netsuiteApp)({ conn_opts: {}, oauth2_answer: { company } });
    expect(opts.account_id).toBe(account);
    expect(opts.oauth2_token_url).toBe(
      `https://${account}.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token`
    );
  });

  it.each([
    ['example.com/x?'],
    ['example.com#'],
    ['a.b'],
    ['a@b'],
    ['1:2'],
    ['1\\2'],
    ['1\n'],
    ['1%2e'],
    [['1']],
  ])('refuses the NetSuite company %j', (company) => {
    expect(() => app(netsuiteApp)({ conn_opts: {}, oauth2_answer: { company } })).toThrow(
      /connection option "company" has the value .*, which is not an account ID/
    );
  });

  it('requires a NetSuite company', () => {
    expect(() => app(netsuiteApp)({ conn_opts: {}, oauth2_answer: {} })).toThrow(
      /company is not set/
    );
  });

  it('takes the QuickBooks company ID', () => {
    const conn_opts = { instance_type: 'quickbooks' };
    const postAuth = app(quickbooksApp);
    expect(postAuth({ conn_opts, oauth2_answer: { realmId: '4620816365' } })).toEqual({
      realm_id: '4620816365',
      url: 'https://quickbooks.api.intuit.com',
    });
    for (const realmId of ['1/2', '1?x', '../1', 'a']) {
      expect(() => postAuth({ conn_opts, oauth2_answer: { realmId } })).toThrow(
        /is not an account ID/
      );
    }
  });
});

describe('Slack user', () => {
  const rest = (slackApp as any)('en').rest_modifiers;

  it.each(['set_options_post_auth', 'set_options_post_auth_code'])(
    'is the one of the answer in %s',
    (name) => {
      const conn_opts = { authed_user: { id: 'U1' } };
      const user = { id: 'U2' };
      expect(rest[name]({ conn_opts, oauth2_answer: { authed_user: user } })).toEqual({
        authed_user: user,
      });
      expect(rest[name]({ conn_opts, oauth2_answer: {} })).toEqual({ authed_user: { id: 'U1' } });
      expect(rest[name]({ conn_opts: {}, oauth2_answer: { authed_user: 'text' } })).toEqual({
        authed_user: {},
      });
    }
  );
});

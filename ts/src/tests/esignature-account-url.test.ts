// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import esignature from '../apps/esignature';
import { ConnectionOptionError } from '../global/helpers/connection-option-error';

/**
 * A request with the option `accountId` is sent to the server of that account: the module calls the function of
 * `connection_update_option` with the connection's options, where `accounts` has the accounts as DocuSign's user
 * information gives them, whose `base_uri` is a complete URL.
 */
describe('the address of a DocuSign account', () => {
  const DEFAULT_ID = '00000000-0000-0000-0000-000000000001';
  const OTHER_ID = '00000000-0000-0000-0000-000000000002';
  const app = esignature('en');

  const account = (account_id: string, base_uri: unknown, is_default = false) => ({
    account_id,
    account_name: `Account ${account_id}`,
    is_default,
    base_uri,
  });

  /** The options that the connection stores when it is authorized */
  const authorize = async (accounts: unknown[]) => {
    jest.spyOn(QorusRequest, 'get').mockResolvedValue({ data: { accounts } } as any);
    return (await app.rest_modifiers.set_options_post_auth({
      conn_opts: { token: 'token', environment: 'account-d' },
    } as any)) as Record<string, any>;
  };

  const getUrl = (conn_opts: unknown, accountId?: string) =>
    app.rest_modifiers.connection_update_option.code({ conn_opts, opts: { accountId } } as any);

  /** The address of a request without the option: the app's URL with the connection's options */
  const getConnectionUrl = (conn_opts: Record<string, any>) =>
    app.rest.url.replace(/{{(\w+)}}/g, (_match, option) => conn_opts[option]);

  const getUrlWithBase = (base_uri: unknown) =>
    getUrl({ accounts: [account(OTHER_ID, base_uri)] }, OTHER_ID);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is the address of the connection for the default account', async () => {
    const conn_opts = await authorize([
      account(OTHER_ID, 'https://other.example.com'),
      account(DEFAULT_ID, 'https://default.example.com', true),
    ]);

    expect(getUrl(conn_opts, DEFAULT_ID)).toBe(
      `https://default.example.com/restapi/v2.1/accounts/${DEFAULT_ID}`
    );
    expect(getUrl(conn_opts, DEFAULT_ID)).toBe(getConnectionUrl(conn_opts));
  });

  it('has the server of another account', async () => {
    const conn_opts = await authorize([
      account(DEFAULT_ID, 'https://default.example.com', true),
      account(OTHER_ID, 'https://other.example.com'),
    ]);

    expect(getUrl(conn_opts, OTHER_ID)).toBe(
      `https://other.example.com/restapi/v2.1/accounts/${OTHER_ID}`
    );
  });

  it.each([
    ['other.example.com', 'other.example.com'],
    ['https://other.example.com', 'other.example.com'],
    ['HTTPS://other.example.com/', 'other.example.com'],
    [' other.example.com/ ', 'other.example.com'],
    ['http://other.example.com', 'other.example.com'],
    ['https://other.example.com:8443', 'other.example.com:8443'],
    ['127.0.0.1:8080', '127.0.0.1:8080'],
  ])('takes the host of the stored value %p', (base_uri, host) => {
    expect(getUrlWithBase(base_uri)).toBe(`https://${host}/restapi/v2.1/accounts/${OTHER_ID}`);
  });

  it('is not given for an account that the connection does not have, or without an account', async () => {
    const conn_opts = await authorize([account(DEFAULT_ID, 'https://default.example.com', true)]);

    expect(getUrl(conn_opts, OTHER_ID)).toBeUndefined();
    expect(getUrl(conn_opts)).toBeUndefined();
    expect(getUrl({}, DEFAULT_ID)).toBeUndefined();
  });

  it.each([undefined, null, '', ' ', 'https://', 'https:///'])(
    'is not given for an account whose stored value %p has no host',
    (base_uri) => {
      expect(getUrlWithBase(base_uri)).toBeUndefined();
    }
  );

  it.each([
    'https://other.example.com/path',
    'other.example.com/path',
    'https://other.example.com?a=1',
    'https://other.example.com#a',
    'https://user@other.example.com',
    'https://https://other.example.com',
    'ftp://other.example.com',
    '//other.example.com',
    'other.example.com\\path',
    'other example.com',
    'other.example.com\nx',
    'other..example.com',
    '-other.example.com',
    'other.example.com:',
    'other.example.com:123456',
    'other.example.com:80:80',
    'https://:443',
    17,
  ])('is refused for an account whose stored value is %p', (base_uri) => {
    let error: unknown;
    try {
      getUrlWithBase(base_uri);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConnectionOptionError);
    expect(error).toMatchObject({ err: 'CONNECTION-OPTION-ERROR', option: 'accounts' });
    expect((error as Error).message).toContain(OTHER_ID);
    // the value can have a password
    expect((error as Error).message).not.toContain(String(base_uri));
  });

  it('is given for an account although another account has a value that is refused', () => {
    const accounts = [
      account(DEFAULT_ID, 'https://default.example.com/path', true),
      account(OTHER_ID, 'https://other.example.com'),
    ];

    expect(getUrl({ accounts }, OTHER_ID)).toBe(
      `https://other.example.com/restapi/v2.1/accounts/${OTHER_ID}`
    );
  });
});

// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import freshdesk from '../apps/freshdesk';
import supabase from '../apps/supabase';
import { ConnectionOptionError } from '../global/helpers/connection-option-error';

/**
 * The post-auth function of an app derives the connection's URL, headers and ping from its options; an option that
 * it cannot use fails the connection with a `ConnectionOptionError`, whose `err` property the server raises as
 * `CONNECTION-OPTION-ERROR` with the function's message (qore#8493).
 */
describe('ConnectionOptionError', () => {
  it('carries the code that the server raises and the option it names', () => {
    const error = new ConnectionOptionError('connection option "base" is not a URL', 'base');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ConnectionOptionError');
    expect(error.message).toBe('connection option "base" is not a URL');
    expect(error.err).toBe('CONNECTION-OPTION-ERROR');
    expect(error.option).toBe('base');
    // the server receives the error's own enumerable properties with the exception
    expect(Object.keys(error)).toEqual(expect.arrayContaining(['err', 'option']));
  });

  it('names no option when the error concerns several', () => {
    const error = new ConnectionOptionError('the "a" and "b" connection options are required');

    expect(error.option).toBeUndefined();
    expect(error.err).toBe('CONNECTION-OPTION-ERROR');
  });
});

describe('the post-auth functions of the apps', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const freshdeskPostAuth = (conn_opts: Record<string, unknown>) =>
    freshdesk('en').rest_modifiers.set_options_post_auth({ conn_opts } as any);

  it.each([{}, { subdomain: 'acme' }, { apiKey: 'key' }, { subdomain: '', apiKey: 'key' }])(
    'Freshdesk refuses the missing options of %p with a message that says what to enter',
    (conn_opts) => {
      let error: unknown;
      try {
        freshdeskPostAuth(conn_opts);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConnectionOptionError);
      expect((error as ConnectionOptionError).message).toBe(
        'the "subdomain" and "apiKey" connection options are required; enter your Freshdesk subdomain ' +
          '(as "mycompany" in "https://mycompany.freshdesk.com") and your API key'
      );
    }
  );

  it.each(['acme', ' https://acme.freshdesk.com/ ', 'acme.freshdesk.com'])(
    'Freshdesk derives its URL from the subdomain %p',
    (subdomain) => {
      expect(freshdeskPostAuth({ subdomain, apiKey: 'key' })).toEqual({
        url: 'https://acme.freshdesk.com',
        apiKey: 'key',
        subdomain: 'acme',
        token: btoa('key:X'),
      });
    }
  );

  const supabasePostAuth = (conn_opts: Record<string, unknown>) =>
    supabase('en').rest_modifiers.set_options_post_auth({ conn_opts } as any);

  it('Supabase refuses a missing option with a ConnectionOptionError', async () => {
    const get = jest.spyOn(QorusRequest, 'get');

    await expect(supabasePostAuth({ token: 'key' })).rejects.toBeInstanceOf(ConnectionOptionError);
    await expect(supabasePostAuth({ projectId: 'p' })).rejects.toBeInstanceOf(ConnectionOptionError);
    expect(get).not.toHaveBeenCalled();
  });

  it('Supabase refuses a project ID that is not a host name, which the lookup does not hide', async () => {
    const get = jest.spyOn(QorusRequest, 'get');

    const result = supabasePostAuth({ projectId: 'not a host', token: 'key' });
    await expect(result).rejects.toBeInstanceOf(ConnectionOptionError);
    await expect(result).rejects.toMatchObject({ option: 'projectId', err: 'CONNECTION-OPTION-ERROR' });
    expect(get).not.toHaveBeenCalled();
  });

  it('Supabase keeps the default ping when the lookup of its tables fails', async () => {
    jest.spyOn(QorusRequest, 'get').mockRejectedValue(new Error('getaddrinfo ENOTFOUND p.supabase.co'));

    await expect(supabasePostAuth({ projectId: 'p', token: 'key' })).resolves.toBeUndefined();
  });

  it('Supabase pings the first table that the lookup finds', async () => {
    const get = jest
      .spyOn(QorusRequest, 'get')
      .mockResolvedValue({ data: { paths: { '/': {}, '/items': {}, '/orders': {} } } } as any);

    await expect(supabasePostAuth({ projectId: 'p', token: 'key' })).resolves.toEqual({
      ping_path: '/rest/v1/items',
    });
    expect(get).toHaveBeenCalledWith(
      { path: '/rest/v1/', headers: { apiKey: 'key' } },
      { url: 'https://p.supabase.co', endpointId: expect.any(String) }
    );
  });

  it('Supabase keeps the default ping when the API lists no table', async () => {
    jest.spyOn(QorusRequest, 'get').mockResolvedValue({ data: { paths: { '/': {} } } } as any);

    await expect(supabasePostAuth({ projectId: 'p', token: 'key' })).resolves.toBeUndefined();
  });
});

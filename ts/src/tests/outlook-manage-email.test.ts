// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import outlook from '../apps/outlook';

const manage = outlook('en').actions.find(
  (action) => action.action === 'manage-email'
) as IQoreAppActionWithFunction;

describe('Outlook manage-email', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
  });
  afterEach(() => jest.restoreAllMocks());

  const request = () => {
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (fetch as jest.Mock).mock.calls[0];
    return [init.method, String(url.url ?? url)];
  };

  // the context of a call has the member "opts" without a value
  it.each([
    ['without options', { conn_opts: { token: 'fixture' } }],
    ['with empty options', { conn_opts: { token: 'fixture' }, opts: undefined }],
  ])('uses the values of the request in a context %s', async (_name, context) => {
    await expect(
      manage.api_function({ messageId: 'm1', action: 'delete' }, undefined, context)
    ).resolves.toMatchObject({ success: true });
    const [method, url] = request();
    expect(method).toBe('DELETE');
    expect(url).toMatch(/\/me\/messages\/m1$/);
  });

  it('moves a message', async () => {
    const context = { conn_opts: { token: 'fixture' }, opts: undefined };
    await expect(
      manage.api_function(
        { messageId: 'm1', action: 'move', targetFolderId: 'f1' },
        undefined,
        context
      )
    ).resolves.toMatchObject({ success: true });
    const [method, url] = request();
    expect(method).toBe('POST');
    expect(url).toMatch(/\/me\/messages\/m1\/move$/);
    expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body)).toEqual({ destinationId: 'f1' });
  });

  // no request is sent, so nothing is deleted or moved
  it.each([
    ['without an action', { messageId: 'm1' }, /action/],
    ['with an empty action', { messageId: 'm1', action: '' }, /action/],
    ['with an action null', { messageId: 'm1', action: null }, /action/],
    ['with an unknown action', { messageId: 'm1', action: 'archive' }, /Invalid action: archive/],
    ['with another case', { messageId: 'm1', action: 'Delete' }, /Invalid action: Delete/],
    ['without a message', { action: 'delete' }, /messageId/],
    ['with an empty message', { messageId: '', action: 'delete' }, /messageId/],
    ['to move without a folder', { messageId: 'm1', action: 'move' }, /targetFolderId/],
    [
      'to move to an empty folder',
      { messageId: 'm1', action: 'move', targetFolderId: '' },
      /targetFolderId/,
    ],
  ])('refuses a request %s', async (_name, data, error) => {
    const context = { conn_opts: { token: 'fixture' }, opts: undefined };
    await expect(manage.api_function(data, undefined, context)).rejects.toThrow(error);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the request also when the context has other options', async () => {
    const context = {
      conn_opts: { token: 'fixture' },
      opts: { messageId: 'other', action: 'delete' },
    };
    await manage.api_function(
      { messageId: 'm1', action: 'move', targetFolderId: 'f1' },
      undefined,
      context
    );
    const [method, url] = request();
    expect(method).toBe('POST');
    expect(url).toMatch(/\/me\/messages\/m1\/move$/);
  });

  it('accepts an ID that is not in the list of messages', () => {
    expect(manage.options?.messageId).toMatchObject({ allowed_values_creatable: true });
  });

  it.each(['.', '..', '%2e%2E', '  '])(
    'refuses the ID %j before any request',
    async (messageId) => {
      const context = { conn_opts: { token: 'fixture' }, opts: undefined };
      for (const action of ['delete', 'move']) {
        await expect(
          manage.api_function({ messageId, action, targetFolderId: 'f1' }, undefined, context)
        ).rejects.toThrow(/messageId/);
      }
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['delete', 'DELETE', ''],
    ['move', 'POST', '/move'],
  ])(
    '%s keeps an ID with special characters in one part of the path',
    async (action, verb, end) => {
      const context = { conn_opts: { token: 'fixture' }, opts: undefined };
      const messageId = 'AAMk-_a/b+c=?x#y/../z';
      // an ID that is encoded already is sent as it is
      for (const id of [messageId, encodeURIComponent(messageId)]) {
        (fetch as jest.Mock).mockClear();
        await manage.api_function(
          { messageId: id, action, targetFolderId: 'f1' },
          undefined,
          context
        );
        const [method, url] = request();
        expect(method).toBe(verb);
        const names = new URL(url).pathname.split('/').map(decodeURIComponent);
        expect(names.slice(names.indexOf('me')).join('|')).toBe(
          ['me', 'messages', messageId, ...(end ? [end.slice(1)] : [])].join('|')
        );
        expect(new URL(url).search).toBe('');
      }
    }
  );

  it.each(['delete', 'move'])(
    '%s gives the error of the service for an unknown ID',
    async (action) => {
      (fetch as jest.Mock).mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: 'ErrorItemNotFound', message: 'The object was not found.' },
            }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          )
      );
      const context = { conn_opts: { token: 'fixture' }, opts: undefined };
      await expect(
        manage.api_function({ messageId: 'gone', action, targetFolderId: 'f1' }, undefined, context)
      ).rejects.toThrow(`Failed to ${action} Outlook email: The object was not found.`);
    }
  );
});

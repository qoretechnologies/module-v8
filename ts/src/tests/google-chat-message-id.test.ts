// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import googleChat from '../apps/google-chat';
import { getGoogleChatMessageIdAllowedValues } from '../apps/google-chat/helpers/get-message-id-allowed-values';

describe('Google Chat custom message IDs', () => {
  const context = { conn_opts: { token: 'fixture' } };
  const message = { spaceId: 'spaces/abc', text: 'Hello' };

  beforeEach(() => {
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () => Response.json({ name: 'spaces/abc/messages/123' }));
  });
  afterEach(() => jest.restoreAllMocks());

  const getAction = (name: string) =>
    googleChat('en').actions.find((entry) => entry.action === name) as IQoreAppActionWithFunction;

  it('offers a free-text create field and retains the existing-message pickers', () => {
    expect(getAction('send_message').options?.messageId).toMatchObject({
      type: 'string',
      required: false,
    });
    expect(getAction('send_message').options?.messageId).not.toHaveProperty('get_allowed_values');
    for (const name of ['get_message', 'delete_message']) {
      expect(getAction(name).options?.messageId).toHaveProperty(
        'get_allowed_values',
        getGoogleChatMessageIdAllowedValues
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, 'client-order-123', 'client-' + 'a'.repeat(56)])(
    'sends the expected create request for %s',
    async (messageId) => {
      const opts = messageId === undefined ? message : { ...message, messageId };
      await expect(
        getAction('send_message').api_function(opts, undefined, context)
      ).resolves.toEqual({ name: 'spaces/abc/messages/123' });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = jest.mocked(fetch).mock.calls[0];
      const target = new URL(String(url));
      expect(target.origin + target.pathname).toBe(
        'https://chat.googleapis.com/v1/spaces/abc/messages'
      );
      expect(Object.fromEntries(target.searchParams)).toEqual(messageId ? { messageId } : {});
      expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer fixture' } });
      expect(JSON.parse(String(init?.body))).toEqual({ text: 'Hello' });
    }
  );

  it.each([
    'spaces/abc/messages/123',
    '',
    'order-123',
    'client-A',
    'client-a_b',
    'client-a\n',
    'client-' + 'a'.repeat(57),
  ])('rejects %j before making a request', async (messageId) => {
    await expect(
      getAction('send_message').api_function({ ...message, messageId }, undefined, context)
    ).rejects.toThrow(/messageId/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

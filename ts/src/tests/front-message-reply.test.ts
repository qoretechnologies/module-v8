// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** What "Reply to conversation" of Front sends, with and without "Save as draft"; a stand-in answers the requests. */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import front from '../apps/front';
import { getFrontChannelAllowedValues } from '../apps/front/helpers/get-channel-allowed-values';

type TValues = Record<string, unknown>;

const messages = '/conversations/cnv_1/messages';
const drafts = '/conversations/cnv_1/drafts';
const sent = { status: 'accepted', message_uid: 'uid_1' };
const draft = {
  _links: { self: 'https://api2.frontapp.com/messages/msg_1' },
  id: 'msg_1',
  message_uid: 'uid_1',
  type: 'email',
  is_inbound: false,
  draft_mode: 'shared',
  error_type: null,
  version: 'v-1',
  created_at: 1767225600.5,
  subject: 'Order',
  blurb: 'Hello',
  body: '<p>Hello</p>',
  text: 'Hello',
};

describe('Front "Reply to conversation"', () => {
  const action = front('en').actions.find(
    ({ action }) => action === 'create_message_reply'
  ) as IQoreAppActionWithFunction;
  const originalFetch = global.fetch;
  let requests: { method?: string; path: string; body?: TValues }[];
  let answer: () => Response;

  beforeEach(() => {
    requests = [];
    answer = () =>
      requests[0].path === messages
        ? Response.json(sent, { status: 202 })
        : Response.json(draft, { status: 200 });
    global.fetch = (async (address: string | URL, init?: RequestInit) => {
      const { pathname } = new URL(address);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method: init?.method, path: pathname, ...(body && { body }) });
      return answer();
    }) as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  const context = { conn_opts: { token: 'fixture' } };
  const reply = (values: TValues) =>
    action.api_function(
      { conversationId: 'cnv_1', body: '<p>Hello</p>', ...values } as never,
      undefined,
      context as never
    );
  const fields = Object.keys((action.response_type as { fields: object }).fields);

  it.each([[{}], [{ isDraft: false }], [{ isDraft: undefined }]])(
    'sends the reply with %j',
    async (values) => {
      const result = await reply({ ...values, subject: 'Order', to: ['a@example.com'] });
      expect(requests).toEqual([
        {
          method: 'POST',
          path: messages,
          body: { body: '<p>Hello</p>', subject: 'Order', to: ['a@example.com'] },
        },
      ]);
      expect(result).toEqual(sent);
      expect(fields).toEqual(expect.arrayContaining(Object.keys(sent)));
    }
  );

  it('sends the reply from the chosen channel', async () => {
    await reply({ isDraft: false, channelId: 'cha_1' });
    expect(requests).toEqual([
      { method: 'POST', path: messages, body: { body: '<p>Hello</p>', channel_id: 'cha_1' } },
    ]);
  });

  it('saves a draft that the teammates see, and sends no message', async () => {
    const result = await reply({
      isDraft: true,
      channelId: 'cha_1',
      subject: 'Order',
      to: ['a@example.com'],
      cc: ['b@example.com'],
      bcc: [],
    });
    expect(requests).toEqual([
      {
        method: 'POST',
        path: drafts,
        body: {
          body: '<p>Hello</p>',
          subject: 'Order',
          to: ['a@example.com'],
          cc: ['b@example.com'],
          channel_id: 'cha_1',
          mode: 'shared',
        },
      },
    ]);
    const { _links, ...message } = draft;
    expect(result).toEqual(message);
    expect(fields).toEqual(expect.arrayContaining(Object.keys(message)));
  });

  it.each([[undefined], [null], ['']])(
    'sends nothing if a draft has the channel %j',
    async (channelId) => {
      await expect(reply({ isDraft: true, channelId })).rejects.toThrow(
        'Nothing was sent: a reply that is saved as a draft needs the channel'
      );
      expect(requests).toEqual([]);
    }
  );

  it('sends no message if Front refuses the draft', async () => {
    answer = () =>
      Response.json(
        { _error: { status: 403, title: 'Forbidden', message: 'Missing scope drafts:write' } },
        { status: 403 }
      );
    await expect(reply({ isDraft: true, channelId: 'cha_1' })).rejects.toThrow(
      'Failed to Create Message Reply'
    );
    expect(requests.map(({ path }) => path)).toEqual([drafts]);
  });

  // fetch() follows a redirect with the status 301 with a GET, whose answer is the list
  it.each([[{ _pagination: { next: null }, _results: [draft] }], [{}]])(
    'fails if Front answers without the new draft: %j',
    async (body) => {
      answer = () => Response.json(body, { status: 200 });
      await expect(reply({ isDraft: true, channelId: 'cha_1' })).rejects.toThrow(
        'Front saved no draft; if the conversation was merged into another one, choose that one'
      );
      expect(requests.map(({ path }) => path)).toEqual([drafts]);
    }
  );

  it('offers the channels of the company, and takes the ID of another one', async () => {
    const channels = [
      { id: 'cha_1', name: 'Support', type: 'smtp', address: 'help@example.com', is_valid: true },
      { id: 'cha_2', type: 'gmail', address: 'old@example.com', is_valid: false },
      { id: 'cha_3', type: 'custom' },
    ];
    answer = () => Response.json({ _results: channels });
    await expect(getFrontChannelAllowedValues(context as never)).resolves.toEqual([
      { value: 'cha_1', display_name: 'Support', desc: 'smtp, help@example.com' },
      {
        value: 'cha_2',
        display_name: 'old@example.com',
        desc: 'gmail, old@example.com, not valid',
      },
      { value: 'cha_3', display_name: 'Channel #cha_3', desc: 'custom' },
    ]);
    expect(requests).toEqual([{ method: 'GET', path: '/channels' }]);
    expect(action.options?.channelId).toMatchObject({
      required: false,
      allowed_values_creatable: true,
    });
  });
});

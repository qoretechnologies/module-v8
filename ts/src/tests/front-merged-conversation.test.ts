// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * What the steps of Front do with a conversation that was merged into another one. A local server answers as Front does,
 * and fetch() follows its redirects.
 */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import http from 'http';
import { AddressInfo } from 'net';
import front from '../apps/front';

type TValues = Record<string, unknown>;

describe('Steps of Front for a merged conversation', () => {
  const actions = front('en').actions as IQoreAppActionWithFunction[];
  const originalFetch = global.fetch;
  let server: http.Server;
  let address: string;
  let requests: string[];
  // the conversations that were merged, each with the one it was merged into
  let merged: Record<string, string>;
  // where a redirect leads: to the same list of the other conversation, or to the conversation itself
  let target: (conversation: string, list?: string) => string;
  let conversationAnswer: (conversation: string) => TValues;
  // the answer to an addition to one conversation instead of the usual one; without a status the connection is closed
  let otherAnswer: { conversation: string; status?: number; body?: TValues } | undefined;

  // what Front answers when something was added, as its documentation shows it
  const sent = { status: 'accepted', message_uid: '1eab543f84a0785f7b6b8967cck18f4d' };
  const draft = {
    id: 'msg_1q15qmtq',
    message_uid: sent.message_uid,
    type: 'email',
    version: 'v-1',
  };
  const comment = { id: 'com_1ywg3f2', body: 'Hello', posted_at: 1698943401.378, is_pinned: false };
  const additionAnswers: Record<string, [number, TValues?]> = {
    messages: [202, sent],
    drafts: [200, draft],
    comments: [201, comment],
    tags: [204],
    followers: [204],
  };

  const respond = (method: string, conversation: string, list?: string): [number, TValues?] => {
    if (method === 'GET') {
      return [200, list ? { _pagination: {}, _results: [] } : conversationAnswer(conversation)];
    }
    return (method === 'POST' && list && additionAnswers[list]) || [204];
  };

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      let body = '';
      request.on('data', (part) => (body += part));
      request.on('end', () => {
        const { method = '', url = '' } = request;
        requests.push([method, url, body].filter(Boolean).join(' '));
        const [, , conversation, list] = url.split('/');
        if (merged[conversation]) {
          const path = target(merged[conversation], list);
          response.writeHead(301, { Location: `${address}/conversations/${path}` }).end();
          return;
        }
        let answer = respond(method, conversation, list);
        if (method === 'POST' && otherAnswer?.conversation === conversation) {
          if (!otherAnswer.status) {
            request.socket.destroy();
            return;
          }
          answer = [otherAnswer.status, otherAnswer.body];
        }
        const [status, value] = answer;
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(value && JSON.stringify(value));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    global.fetch = ((url: string, init?: RequestInit) =>
      originalFetch(url.replace('https://api2.frontapp.com', address), init)) as typeof fetch;
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    requests = [];
    merged = { cnv_1: 'cnv_2' };
    target = (conversation, list) => [conversation, list].filter(Boolean).join('/');
    conversationAnswer = (id) => ({ _links: {}, id, status: 'unassigned' });
    otherAnswer = undefined;
  });

  const run = (name: string, values: TValues) =>
    actions
      .find(({ action }) => action === name)!
      .api_function({ conversationId: 'cnv_1', ...values } as never, undefined, {
        conn_opts: { token: 'fixture' },
      } as never);
  const posted = () => requests.filter((request) => request.startsWith('POST'));
  const changed = (values: TValues) => (conversationId: string) => ({
    success: true,
    conversationId,
    ...values,
  });
  const tagIds = ['tag_1'];
  const teammateIds = ['tea_1'];

  const additions: [string, string, TValues, TValues, (conversationId: string) => TValues][] = [
    ['create_message_reply', 'messages', { body: 'Hello' }, { body: 'Hello' }, () => sent],
    [
      'create_message_reply',
      'drafts',
      { body: 'Hello', isDraft: true, channelId: 'cha_1' },
      { body: 'Hello', channel_id: 'cha_1', mode: 'shared' },
      () => draft,
    ],
    ['add_conversation_comment', 'comments', { body: 'Hello' }, { body: 'Hello' }, () => comment],
    ['add_conversation_tag', 'tags', { tagIds }, { tag_ids: tagIds }, changed({ tagIds })],
    [
      'add_conversation_followers',
      'followers',
      { teammateIds },
      { teammate_ids: teammateIds },
      changed({ teammateIds }),
    ],
  ];

  describe.each(additions)('%s (%s)', (name, list, values, request, result) => {
    const body = JSON.stringify(request);

    it('adds to the other conversation, and names it', async () => {
      await expect(run(name, values)).resolves.toEqual(result('cnv_2'));
      expect(requests).toEqual([
        `POST /conversations/cnv_1/${list} ${body}`,
        `GET /conversations/cnv_2/${list}`,
        'GET /conversations/cnv_1',
        'GET /conversations/cnv_2',
        `POST /conversations/cnv_2/${list} ${body}`,
      ]);
    });

    it('adds to the other conversation if the redirect leads to the conversation itself', async () => {
      target = (conversation) => conversation;
      await expect(run(name, values)).resolves.toEqual(result('cnv_2'));
      expect(posted()).toEqual([
        `POST /conversations/cnv_1/${list} ${body}`,
        `POST /conversations/cnv_2/${list} ${body}`,
      ]);
    });

    it('sends one request if the conversation was not merged', async () => {
      merged = {};
      await expect(run(name, values)).resolves.toEqual(result('cnv_1'));
      expect(requests).toEqual([`POST /conversations/cnv_1/${list} ${body}`]);
    });

    it.each([[500], [429], [undefined]])(
      'does not try again if the other conversation answers with the status %j',
      async (status) => {
        otherAnswer = { conversation: 'cnv_2', status };
        await expect(run(name, values)).rejects.toThrow('conversations/cnv_2/');
        expect(posted()).toEqual([
          `POST /conversations/cnv_1/${list} ${body}`,
          `POST /conversations/cnv_2/${list} ${body}`,
        ]);
      }
    );
  });

  it('adds to the last one of several merged conversations', async () => {
    merged = { cnv_1: 'cnv_2', cnv_2: 'cnv_3' };
    await expect(run('add_conversation_tag', { tagIds })).resolves.toMatchObject({
      conversationId: 'cnv_3',
    });
    expect(posted()).toHaveLength(2);
  });

  it.each(additions)(
    '%s (%s) fails if the answer is the same conversation',
    async (name, _list, values) => {
      merged = {};
      otherAnswer = { conversation: 'cnv_1', status: 200, body: { id: 'cnv_1' } };
      await expect(run(name, values)).rejects.toThrow('Nothing was changed in Front');
      expect(posted()).toHaveLength(1);
    }
  );

  it.each([[{}], [{ id: 'cnv_1' }], [{ id: 'msg_1' }], [{ id: 5 }], [{ _results: [] }]])(
    'fails if the other conversation is not known: %j',
    async (answer) => {
      conversationAnswer = () => answer;
      await expect(run('add_conversation_tag', { tagIds })).rejects.toThrow(
        'Nothing was changed in Front: the conversation cnv_1 was merged into another one; choose that one'
      );
      expect(posted()).toHaveLength(1);
    }
  );

  it('sends the request to one other conversation only', async () => {
    conversationAnswer = (id) => {
      // merged again between the two requests
      merged = { cnv_1: 'cnv_2', cnv_2: 'cnv_3' };
      return { id };
    };
    await expect(run('create_message_reply', { body: 'Hello' })).rejects.toThrow(
      'Nothing was changed in Front: the conversation cnv_1 was merged into cnv_2; choose that one'
    );
    expect(posted()).toEqual([
      'POST /conversations/cnv_1/messages {"body":"Hello"}',
      'POST /conversations/cnv_2/messages {"body":"Hello"}',
    ]);
  });

  it.each([
    ['add_conversation_tag', { tagIds }, { status: 'pending' }],
    ['add_conversation_followers', { teammateIds }, { id: 'tea_1' }],
  ])('%s fails if Front does not confirm the change: %j, %j', async (name, values, body) => {
    merged = {};
    otherAnswer = { conversation: 'cnv_1', status: 200, body };
    await expect(run(name, values)).rejects.toThrow(
      'Front did not confirm the change of the conversation cnv_1'
    );
    expect(requests).toHaveLength(1);
  });

  it.each([
    ['remove_conversation_tag', { tagIds }, 'DELETE', '/tags {"tag_ids":["tag_1"]}'],
    ['update_conversation', { status: 'archived' }, 'PATCH', ' {"status":"archived"}'],
    [
      'update_conversation_assignee',
      { assigneeId: 'tea_1' },
      'PUT',
      '/assignee {"assignee_id":"tea_1"}',
    ],
  ])('%s reaches the other conversation with its method', async (name, values, method, rest) => {
    await expect(run(name, values)).resolves.toMatchObject({ success: true });
    expect(requests).toEqual([
      `${method} /conversations/cnv_1${rest}`,
      `${method} /conversations/cnv_2${rest}`,
    ]);
  });
});

// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import createHelpScoutApp from '../apps/helpscout';
import * as helpScout from '../apps/helpscout/helpers/constants';

// A request that replaces a whole list keeps the values that the caller does not change

const run = (app: any, name: string, opts: any): Promise<any> =>
  app.actions
    .find((entry: any) => entry.action === name)
    .api_function(opts, {}, { conn_opts: { token: 't' } });

afterEach(() => jest.restoreAllMocks());

describe('Help Scout: add tags', () => {
  let requests: any[];
  let answer: any;

  beforeEach(() => {
    requests = [];
    answer = {
      id: 5,
      tags: [
        { id: 1, tag: 'vip' },
        { id: 2, tag: 'Billing' },
      ],
    };
    jest.spyOn(helpScout, 'helpScoutApiClient').mockImplementation(async (request: any) => {
      requests.push([request.method, request.path, request.body]);
      return request.method === 'GET' ? answer : {};
    });
  });
  const add = (tags: any) => run(createHelpScoutApp('en'), 'add_tags', { conversationId: 5, tags });
  const changes = () => requests.filter(([method]) => method !== 'GET');

  it('keeps the tags that the conversation has', async () => {
    await expect(add(['new'])).resolves.toEqual({
      conversationId: 5,
      tags: ['vip', 'Billing', 'new'],
    });
    expect(requests).toEqual([
      ['GET', 'conversations/5', undefined],
      ['PUT', 'conversations/5/tags', { tags: ['vip', 'Billing', 'new'] }],
    ]);
  });

  it('adds a tag once, whatever its case', async () => {
    await add(['BILLING', 'new', 'New']);
    expect(changes()).toEqual([
      ['PUT', 'conversations/5/tags', { tags: ['vip', 'Billing', 'new'] }],
    ]);
  });

  it('changes nothing if the conversation has all of the tags', async () => {
    await expect(add(['VIP'])).resolves.toEqual({ conversationId: 5, tags: ['vip', 'Billing'] });
    expect(changes()).toEqual([]);
  });

  it('adds the first tag of a conversation', async () => {
    answer = { id: 5, tags: [] };
    await add(['new']);
    expect(changes()).toEqual([['PUT', 'conversations/5/tags', { tags: ['new'] }]]);
  });

  it.each([
    ['an empty list', [], /at least one tag is required/],
    ['an empty name', ['new', ''], /must be a text that is not empty/],
    ['a blank name', ['   '], /must be a text that is not empty/],
    ['no name', [null], /must be a text that is not empty/],
  ])('sends nothing for %s', async (_name, tags, message) => {
    await expect(add(tags)).rejects.toThrow(message);
    expect(requests).toEqual([]);
  });

  it('changes nothing if the current tags are not known', async () => {
    answer = { id: 5 };
    await expect(add(['new'])).rejects.toThrow(/no list of the current tags/);
    answer = { id: 5, tags: [{ id: 1, tag: 'vip' }, { id: 2 }] };
    await expect(add(['new'])).rejects.toThrow(/a tag without a name/);
    expect(changes()).toEqual([]);
  });
});

// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { slackClient } from '../apps/slack/client';
import Channels from '../apps/slack/actions/list-channels.action';
import Users from '../apps/slack/actions/list-users.action';
import History from '../apps/slack/actions/get-channel-history.action';
import Search from '../apps/slack/actions/search-messages.action';
import ChannelCreated from '../apps/slack/triggers/channel-created.trigger';
import Message from '../apps/slack/triggers/new-message.trigger';
import Mention from '../apps/slack/triggers/app-mention.trigger';
import Reaction from '../apps/slack/triggers/new-reaction.trigger';
import { getSlackUsersAllowedValues } from '../apps/slack/helpers/get-users-allowed-values';
import { getSlackChannelsAllowedValues } from '../apps/slack/helpers/get-channels-allowed-values';
import { getSlackArchivedChannelsAllowedValues } from '../apps/slack/helpers/get-archived-channels-allowed-values';
import { runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';

const context = {
  conn_opts: { token: 'fixture', authed_user: { access_token: 'fixture' } },
  opts: { channel: 'C' },
};
const next = { response_metadata: { next_cursor: 'next' } };
const call = (action: any, options: object) => action.api_function(options, {}, context);
let get: jest.SpyInstance;
beforeEach(() => {
  get = jest.spyOn(slackClient, 'get').mockRejectedValue(new Error('unexpected GET'));
  jest.spyOn(slackClient, 'post').mockRejectedValue(new Error('unexpected POST'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

it.each([
  ['members', Users],
  ['channels', Channels],
  ['messages', History],
] as const)('reports incomplete and complete %s', async (field, action) => {
  const opts = { limit: 1, channel: 'C' };
  get
    .mockResolvedValueOnce({ [field]: [1], ...next })
    .mockResolvedValueOnce({ [field]: [1, 2] })
    .mockResolvedValueOnce({ [field]: [1] });
  for (const has_more of [true, true, false]) {
    expect(await call(action, opts)).toEqual({ [field]: [1], has_more });
  }
  expect(get).toHaveBeenCalledTimes(3);
});

it('flags history with more but no cursor and refuses an incomplete trigger poll', async () => {
  const page = { messages: [{ ts: '1' }], has_more: true };
  get.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
  expect((await call(History, { channel: 'C' })).has_more).toBe(true);
  const poll = single(Message, { version: 1, delivered: ['0.000001'] });
  await expect(poll.run()).rejects.toThrow(/incomplete/i);
  expect(poll.position().delivered).toEqual(['0.000001']);
});

it('counts matches across search pages and sends query parameters', async () => {
  get
    .mockResolvedValueOnce({ messages: { matches: [1], pagination: { next_cursor: 'second' } } })
    .mockResolvedValueOnce({ messages: { matches: [2, 3] } });
  expect(await call(Search, { query: 'hello', count: 2 })).toEqual({
    matches: [1, 2],
    has_more: true,
  });
  expect(get.mock.calls.map(([path, o]) => [path, o.params])).toEqual(
    ['*', 'second'].map((cursor) => ['search.messages', { cursor, query: 'hello', count: 2 }])
  );
});
it('rejects repeated search cursors even at the limit', async () => {
  const page = { messages: { matches: [1], pagination: { next_cursor: 'same' } } };
  get.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
  await expect(call(Search, { query: 'hello', count: 2 })).rejects.toThrow(/repeated/);
});
it.each([{ total: 2 }, { paging: { page: 1, pages: 2 } }])(
  'reports search pagination even without a cursor (%j)',
  async (metadata) => {
    get.mockResolvedValueOnce({ messages: { matches: [1], ...metadata } });
    expect(await call(Search, { query: 'hello' })).toEqual({ matches: [1], has_more: true });
  }
);

it.each([
  ['members', getSlackUsersAllowedValues],
  ['channels', getSlackChannelsAllowedValues],
  ['channels', getSlackArchivedChannelsAllowedValues],
] as const)('reads %s choices past 2000 before filtering', async (field, choices) => {
  get
    .mockResolvedValueOnce({
      [field]: Array(2000).fill({ id: 'first', deleted: true, name: 'first' }),
      ...next,
    })
    .mockResolvedValueOnce({ [field]: [{ id: 'last', name: 'last', is_archived: true }] });
  expect(await (choices as any)(context)).toContainEqual(
    expect.objectContaining({ value: 'last' })
  );
});

function single(trigger: any, initial?: any) {
  let position = initial;
  const update = jest.fn();
  const run = () =>
    runWithTriggerCheckpoint(
      {
        get: () => position,
        set: (p) => {
          position = p;
        },
        poll: { max_events: 1 },
      },
      () => trigger.event_function(context, update, () => false)
    );
  return { run, update, position: () => position };
}

it.each([Message, Mention])(
  'uses one initial page and resumes $action across pages and partial polls',
  async (trigger) => {
    if (trigger === Mention)
      (slackClient.post as jest.Mock).mockImplementation(async (path) => {
        if (path !== 'auth.test') throw new Error('unexpected POST');
        return { user_id: 'bot' };
      });
    const msg = (n: number, text = '<@bot>') => ({
      type: 'message',
      ts: '1700000000.' + String(n).padStart(6, '0'),
      text,
    });
    const poll = single(trigger);
    get.mockResolvedValueOnce({ messages: [msg(1, 'ordinary')], ...next });
    await poll.run();
    expect(get).toHaveBeenCalledTimes(1);
    expect(poll.position().delivered).toEqual([msg(1).ts]);
    const ignored = Array.from({ length: 50 }, (_, i) => ({ ...msg(100 - i), type: 'other' }));
    get
      .mockResolvedValueOnce({ messages: ignored, ...next })
      .mockResolvedValueOnce({ messages: [msg(3), msg(2)] });
    await poll.run();
    expect(get.mock.calls[2][1].params).toMatchObject({ oldest: msg(1).ts, cursor: 'next' });
    expect(poll.position().delivered).toEqual([msg(2).ts]);
    get.mockResolvedValueOnce({ messages: [...ignored, msg(3)] });
    await poll.run();
    expect(get.mock.calls[3][1].params.oldest).toBe(msg(2).ts);
    expect(poll.update.mock.calls.map(([e]) => e.ts)).toEqual([msg(2).ts, msg(3).ts]);
    expect(poll.position().delivered).toEqual([msg(100).ts]);
  }
);

it('resumes a legacy checkpoint in a running trigger and saves only after delivery', async () => {
  let position: any = { version: 1, delivered: ['10.000002', '10.000001'] };
  const update = jest.fn();
  get.mockResolvedValueOnce({ messages: [{ ts: '10.000003' }] });
  const deadline = Date.now() + 2000;
  await runWithTriggerCheckpoint(
    {
      get: () => position,
      set: (p) => {
        position = p;
      },
    },
    () =>
      (Message as any).event_function(
        context,
        update,
        () => Date.now() >= deadline || update.mock.calls.length > 0
      )
  );
  expect(get.mock.calls[0][1].params.oldest).toBe('10.000002');
  expect(position.delivered).toEqual(['10.000003']);
});

it('uses only one capped page for an example', async () => {
  get.mockResolvedValueOnce({ messages: [{ ts: '1' }], ...next });
  expect(await (Message as any).get_example_event_data(context)).toMatchObject({ ts: '1' });
  expect(get).toHaveBeenCalledTimes(1);
});

it('reads later pages of reactions over GET', async () => {
  get.mockResolvedValueOnce({ items: [], ...next }).mockResolvedValueOnce({
    paging: { total: 999, pages: 20, page: 2 },
    items: [
      {
        type: 'message',
        channel: 'C',
        message: { ts: '1', reactions: [{ name: 'ok', users: ['U'] }] },
      },
    ],
  });
  expect(await (Reaction as any).get_example_event_data(context)).toMatchObject({ reaction: 'ok' });
  expect(get.mock.calls[1][0]).toBe('reactions.list');
  expect(get.mock.calls[1][1].params).toMatchObject({ full: true, cursor: 'next' });
});

it('retains the entire channel baseline across long-running polls', async () => {
  const time = Math.floor(Date.now() / 1000) + 1;
  const channels = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), created: time }));
  const page = { channels, ...next };
  const end = { channels: [{ id: 'last', created: time }] };
  get
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(end)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      channels: [
        ...end.channels,
        { id: 'invited', created: time - 200 },
        { id: 'unarchived', created: time - 100 },
        { id: 'previous', created: time - 2 },
        { id: 'added', created: time + 1 },
      ],
    });
  // Terminate even if a broken key suppresses the expected update.
  const deadline = Date.now() + 5000;
  let position: any;
  const update = jest.fn();
  await runWithTriggerCheckpoint(
    {
      get: () => position,
      set: (p) => {
        position = p;
      },
    },
    () =>
      (ChannelCreated as any).event_function(
        context,
        update,
        () => Date.now() >= deadline || get.mock.calls.length > 4 || update.mock.calls.length > 0
      )
  );
  expect(position.delivered).toHaveLength(1003);
  expect(position.delivered).toContain('last');
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][0].channel.id).toBe('added');
});

it('keeps the previous timestamp on a failed second page and retries the same range', async () => {
  const poll = single(Message, { version: 1, delivered: ['10.000001'] });
  const first = { messages: [{ ts: '10.000003' }], ...next };
  get.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('ratelimited'));
  await expect(poll.run()).rejects.toThrow('ratelimited');
  expect(poll.update).not.toHaveBeenCalled();
  expect(poll.position().delivered).toEqual(['10.000001']);
  get.mockResolvedValueOnce(first).mockResolvedValueOnce({ messages: [{ ts: '10.000002' }] });
  await poll.run();
  expect(get.mock.calls[2][1].params.oldest).toBe('10.000001');
  expect(poll.position().delivered).toEqual(['10.000002']);
});

it('takes a single capped page as the position even without any mentions', async () => {
  (slackClient.post as jest.Mock).mockResolvedValueOnce({ user_id: 'bot' });
  get.mockResolvedValueOnce({
    messages: Array.from({ length: 15 }, (_, i) => ({ ts: String(60000 - i), text: 'ordinary' })),
    has_more: true,
    ...next,
  });
  const poll = single(Mention);
  await poll.run();
  expect(poll.position().delivered).toEqual(['60000']);
  expect(get).toHaveBeenCalledTimes(1);
  expect(poll.update).not.toHaveBeenCalled();
});

it.each(['invalid', 'throws'])('replaces an unreadable running position (%s)', async (mode) => {
  get.mockResolvedValueOnce({ messages: [{ ts: '10.000001' }] });
  const read = () => {
    if (mode === 'throws') throw new Error('unavailable');
    return { version: 1, delivered: [null] };
  };
  const set = jest.fn();
  const update = jest.fn();
  const end = Date.now() + 1000;
  await runWithTriggerCheckpoint({ get: read, set }, () =>
    (Message as any).event_function(
      context,
      update,
      () => set.mock.calls.length > 0 || Date.now() > end
    )
  );
  expect(set).toHaveBeenCalledWith({ version: 1, delivered: ['10.000001'] });
  expect(update).not.toHaveBeenCalled();
  await expect(
    runWithTriggerCheckpoint({ get: read, set, poll: { max_events: 1 } }, () =>
      (Message as any).event_function(context, update, () => false)
    )
  ).rejects.toThrow(/unavailable|not readable/);
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([300, 60000])(
  'uses the released 50-message window for an empty mention checkpoint (%i)',
  async (count) => {
    (slackClient.post as jest.Mock).mockResolvedValueOnce({ user_id: 'bot' });
    const messages = Array.from({ length: count }, (_, i) => ({
      ts: String(count - i),
      text: i === 1 || i >= 50 ? '<@bot>' : 'ordinary',
    }));
    get.mockImplementationOnce(async (_path, opts) => ({
      messages: messages.slice(0, opts.params.limit),
      ...next,
    }));
    const update = jest.fn();
    let stored = { version: 1, delivered: [] as string[] };
    const end = Date.now() + 1500;
    await runWithTriggerCheckpoint(
      {
        get: () => stored,
        set: (p) => {
          stored = p as typeof stored;
        },
      },
      () =>
        (Mention as any).event_function(
          context,
          update,
          () => Date.now() > end || stored.delivered[0] === String(count)
        )
    );
    expect(get.mock.calls[0][1].params).toEqual({ channel: 'C', limit: 50 });
    expect(update.mock.calls.map(([e]) => e.ts)).toEqual([String(count - 1)]);
    expect(stored.delivered).toEqual([String(count)]);
  }
);

it('orders the complete scan before a partial single poll even when pages advance in time', async () => {
  const poll = single(Message, { version: 1, delivered: ['1'] });
  get
    .mockResolvedValueOnce({ messages: [{ ts: '3' }, { ts: '2' }], ...next })
    .mockResolvedValueOnce({ messages: [{ ts: '5' }, { ts: '4' }] });
  await poll.run();
  expect(poll.position().delivered).toEqual(['2']);
});

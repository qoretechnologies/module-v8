// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** Slack's trigger for new channels with a stand-in for the list of the channels. */

import slack from '../apps/slack';
import { slackClient } from '../apps/slack/client';
import ChannelCreated from '../apps/slack/triggers/channel-created.trigger';
import { ITriggerCheckpoint, runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

const channelsOf = (...ids: number[]) =>
  ids.map((n) => ({ id: `C${n}`, name: `channel-${n}`, created: 1_800_000_000 + n }));

afterEach(() => {
  jest.restoreAllMocks();
});

it('replaces the old channel.id checkpoint and emits each new channel once', async () => {
  const time = Math.floor(Date.now() / 1000) - 5;
  const since = new Date(time * 1000).toISOString();
  let position: Record<string, any> = { version: 1, delivered: [null], since, lastPollTime: since };
  const channels = [{ id: 'old', name: 'old', created: time - 1 }];
  jest.spyOn(slackClient, 'get').mockImplementation(async (path) => {
    if (path !== 'conversations.list') throw new Error('unexpected GET');
    return { channels } as any;
  });
  jest.spyOn(slackClient, 'post').mockRejectedValue(new Error('unexpected POST'));
  const update = jest.fn();
  const poll = () =>
    runWithTriggerCheckpoint(
      {
        get: () => position,
        set: (next) => {
          position = next;
        },
        poll: { max_events: 10 },
      },
      () =>
        (ChannelCreated as any).event_function(
          { conn_opts: { token: 'fixture' } },
          update,
          () => false
        )
    );
  await poll();
  expect(update).not.toHaveBeenCalled();
  expect(position.delivered).toEqual([]);
  channels.push(
    { id: 'invited', name: 'private', created: time - 200 },
    { id: 'restored', name: 'unarchived', created: time - 100 }
  );
  channels.push(
    { id: 'a', name: 'a', created: time + 1 },
    { id: 'b', name: 'b', created: time + 2 }
  );
  await poll();
  await poll();
  expect(update.mock.calls.map(([event]) => event.channel.id).sort()).toEqual(['a', 'b']);
  expect(update.mock.calls[0][0]).toEqual({ type: 'channel_created', channel: expect.any(Object) });
});

const run = async (lists: number[][], position?: unknown) => {
  const { event_function } = slack('en').actions.find(
    ({ action }) => action === 'channel_created'
  ) as any;
  const reported: string[] = [];
  let state = position;
  let polls = 0;
  jest
    .spyOn(slackClient, 'fetchPaginatedPost')
    .mockImplementation(
      async () => channelsOf(...lists[Math.min(polls++, lists.length - 1)]) as never
    );
  const checkpoint: ITriggerCheckpoint = {
    get: () => position as Record<string, any> | undefined,
    set: (value) => {
      state = value;
    },
  };
  await runWithTriggerCheckpoint(checkpoint, () =>
    event_function(
      { conn_opts: { token: 'fixture' }, opts: {} },
      (event: { channel: { id: string } }) => {
        reported.push(event.channel.id);
      },
      () => polls > lists.length + 1
    )
  );
  return { reported, state };
};

describe('Slack "channel created"', () => {
  it('reports each new channel once', async () => {
    const { reported } = await run([
      [1, 2],
      [1, 2, 3],
      [1, 2, 3, 4, 5],
    ]);
    expect(reported).toEqual(['C3', 'C4', 'C5']);
  });

  it('goes on after a restart', async () => {
    const { state } = await run([[1, 2]]);
    const { reported } = await run([[1, 2, 3]], state);
    expect(reported).toEqual(['C3']);
  });

  it('reports none of the channels that exist when a position without channel IDs is read', async () => {
    const { reported } = await run(
      [
        [1, 2],
        [1, 2, 3],
      ],
      { version: 1, delivered: [null] }
    );
    expect(reported).toEqual(['C3']);
  });
});

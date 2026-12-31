// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { slackClient } from '../apps/slack/client';
import ChannelCreated from '../apps/slack/triggers/channel-created.trigger';
import { runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';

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

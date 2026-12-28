// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** Slack's trigger for new channels with a stand-in for the list of the channels. */

import slack from '../apps/slack';
import { slackClient } from '../apps/slack/client';
import { ITriggerCheckpoint, runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

const channels = (...ids: number[]) =>
  ids.map((n) => ({ id: `C${n}`, name: `channel-${n}`, created: 1_800_000_000 + n }));

afterEach(() => {
  jest.restoreAllMocks();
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
      async () => channels(...lists[Math.min(polls++, lists.length - 1)]) as never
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

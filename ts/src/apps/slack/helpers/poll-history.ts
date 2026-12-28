// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { DEFAULT_TRIGGER_POLLING_INTERVAL } from '../../../global/constants';
import {
  delayOrCancel,
  deliverSinglePoll,
  establishPosition,
} from '../../../global/helpers/event-triggers';
import { createPollReporter } from '../../../global/helpers/poll-report';
import {
  getTriggerPoll,
  loadPollPosition,
  loadTriggerCheckpoint,
  saveTriggerCheckpoint,
  storePollPosition,
} from '../../../global/helpers/trigger-checkpoint';
import { slackClient } from '../client';
import { SlackError } from '../constants';
import { TSlackMessage } from '../response-types';

type Position = { version: 1; delivered: string[]; since?: string; lastPollTime?: string };
const validTs = (ts: unknown): ts is string =>
  typeof ts === 'string' && /^\d+(\.\d{1,6})?$/.test(ts);
const isPosition = (p: any): p is Position =>
  p?.version === 1 && Array.isArray(p.delivered) && p.delivered.every(validTs);
const fromMs = (ms: number) => (ms / 1000).toFixed(6);

export async function readHistory(token: string, channel: string, oldest?: string, limit = 200) {
  const options = {
    token,
    path: 'conversations.history',
    itemsPath: 'messages',
    params: { channel, ...(oldest ? { oldest } : {}) },
  };
  // A baseline or an example needs just one response, even when Slack caps a page at 15.
  let messages: TSlackMessage[];
  if (oldest) {
    messages = await slackClient.fetchPaginatedPost<TSlackMessage>({ ...options, allPages: true });
  } else {
    const page = await slackClient.get<{ messages: TSlackMessage[] }>(options.path, {
      token,
      params: { channel, limit },
    });
    messages = page.messages;
  }
  if (!Array.isArray(messages) || messages.some((m) => !validTs(m.ts)))
    throw new SlackError('Invalid Slack history response');
  // Slack orders each page newest first. The pages themselves can cover time windows in either order.
  return messages.sort((a, b) => Number(b.ts) - Number(a.ts));
}

/** Persist the exact Slack ts. Advance past filtered messages only after the whole scan succeeds. */
export async function pollHistory<T extends { ts: string }>(
  name: string,
  token: string,
  channel: string,
  select: (messages: TSlackMessage[]) => T[],
  update: (item: T) => unknown,
  shouldStop: () => boolean,
  legacyEmptyWindow?: number
) {
  const poll = getTriggerPoll();
  const reporter = createPollReporter();
  let oldest: string;
  let since: string;
  let lastPollTime: string;
  const position = (): Position => ({
    version: 1,
    delivered: [oldest],
    ...(poll ? { since, lastPollTime } : {}),
  });
  let baseline = false;
  const start = async () => {
    const started = Date.now();
    const checkpoint = poll ? loadPollPosition(name, isPosition) : loadTriggerCheckpoint(name);
    // A running trigger takes a fresh baseline when it cannot restore the old one.
    const stored = isPosition(checkpoint) ? checkpoint : undefined;
    since = stored?.since ?? new Date(Math.min(poll?.sinceMs ?? started, started)).toISOString();
    lastPollTime = stored?.lastPollTime ?? since;
    if (stored || poll?.sinceMs !== undefined) {
      // Older checkpoints contain many keys, possibly in reverse order.
      oldest =
        stored?.delivered.reduce((max, ts) => (Number(ts) > Number(max) ? ts : max), '0') ?? '0';
      if (oldest === '0' && poll) oldest = fromMs(Date.parse(lastPollTime));
      return;
    }
    const messages = await readHistory(token, channel);
    baseline = true;
    oldest = messages[0]?.ts ?? fromMs(started);
    if (poll) await storePollPosition(position(), false);
    else await saveTriggerCheckpoint(name, position());
  };
  const scan = async () => {
    const started = new Date().toISOString();
    // An empty legacy mention checkpoint only covers the last 50 messages. Scan that
    // window once, then use the newest raw timestamp even if nothing matched.
    const migrating = !poll && oldest === '0' && legacyEmptyWindow !== undefined;
    const messages = migrating
      ? await readHistory(token, channel, undefined, legacyEmptyWindow)
      : await readHistory(token, channel, oldest);
    // History is newest first. Deliver oldest first so the saved timestamp never skips a pending event.
    const events = select(messages).reverse();
    const deliver = async (event: T) => {
      await update(event);
      oldest = event.ts;
      if (!poll) await saveTriggerCheckpoint(name, position());
    };
    const isNew = (event: { ts: string }) => Number(event.ts) > Number(oldest);
    if (poll) {
      const { more, failure } = await deliverSinglePoll(events, poll, shouldStop, isNew, deliver);
      if (!more) {
        if (messages.length && isNew(messages[0])) oldest = messages[0].ts;
        lastPollTime = started;
      }
      await storePollPosition(position(), more);
      if (failure) throw failure.error;
    } else {
      for (const event of events) {
        if (shouldStop()) return;
        if (isNew(event)) await deliver(event);
      }
      if ((messages.length && isNew(messages[0])) || (migrating && !messages.length)) {
        oldest = messages[0]?.ts ?? fromMs(Date.parse(started));
        await saveTriggerCheckpoint(name, position());
      }
    }
  };
  if (poll) {
    await start();
    if (!baseline) await scan();
    return;
  }
  if (!(await establishPosition(reporter, shouldStop, start))) return;
  while (!shouldStop()) {
    try {
      await scan();
      reporter.recovered();
    } catch (error) {
      reporter.failed(error);
    }
    await delayOrCancel(DEFAULT_TRIGGER_POLLING_INTERVAL, shouldStop);
  }
}

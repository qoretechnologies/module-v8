// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { subscribe } from 'node:diagnostics_channel';
import { getTriggerCheckpoint, ITriggerCheckpoint } from './trigger-checkpoint';

// QorusRequest uses zero when it never got an HTTP response. Keep only the status across
// app-specific error wrappers: messages and response bodies can contain credentials.
const requestStatus = (error: unknown): number | undefined => {
  try {
    const status = (error as { statusCode?: number } | null)?.statusCode;
    return status === 0 ||
      (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599)
      ? status
      : undefined;
  } catch {
    // Even reading a property of a thrown object can fail.
    return undefined;
  }
};

export const withRequestStatus = <T extends Error>(wrapped: T, error: unknown): T => {
  const statusCode = requestStatus(error);
  if (statusCode !== undefined) {
    Object.defineProperty(wrapped, 'statusCode', { value: statusCode, configurable: true });
  }
  return wrapped;
};

type TPollAnswers = {
  /** The HTTP status of the answer that failed; null if several failed with different ones */
  failed?: number | null;
};

/** The running polls by the checkpoint API of their trigger, which follows all calls of the trigger */
const polls = new WeakMap<ITriggerCheckpoint, TPollAnswers>();

/** The polls by the requests that they sent */
const requests = new WeakMap<object, TPollAnswers>();

type TRequestEvent = {
  request: object;
  response?: { statusCode?: number };
};

// Node.js publishes these events for each request of fetch() and of the modules http and https, which all libraries use
const requestChannels = ['undici:request:create', 'http.client.request.start'];
const answerChannels = ['undici:request:headers', 'http.client.response.finish'];

const onRequest = ({ request }: TRequestEvent) => {
  const checkpoint = getTriggerCheckpoint();
  const poll = checkpoint && polls.get(checkpoint);
  if (poll) {
    // the app goes on after an answer that failed: that one is no reason for a later failure
    delete poll.failed;
    requests.set(request, poll);
  }
};

const onAnswer = ({ request, response }: TRequestEvent) => {
  const poll = requests.get(request);
  const status = requestStatus(response);
  if (poll && status && status >= 400) {
    poll.failed = poll.failed === undefined || poll.failed === status ? status : null;
  }
};

let listening = false;

/** Listens to the requests of this process, from the first trigger on; without these events, no poll has answers */
const listen = () => {
  if (listening) return;
  listening = true;
  const listenTo = (channels: string[], listener: (event: TRequestEvent) => void) =>
    channels.forEach((channel) =>
      subscribe(channel, (event) => {
        try {
          listener(event as TRequestEvent);
        } catch {
          // An error here would end the process, and must not reach the request.
        }
      })
    );
  try {
    listenTo(requestChannels, onRequest);
    listenTo(answerChannels, onAnswer);
  } catch {
    // The warnings have the status of the error itself then, if it has one.
  }
};

/**
 * One reporter per running trigger. The host owns the app/action identity and formats the warning.
 *
 * Most apps make an error of their own from the error of a request, with the text only, so its HTTP status is gone. If
 * the error has no status, the one of the poll's last answer is reported, if that answer failed. An answer that failed
 * is forgotten when the poll sends another request, and when the poll ends. If requests that ran at the same time failed
 * with different statuses, none is reported.
 *
 * The limit: if an app expects an answer such as 404, and then fails for another reason without another request, the
 * status of that answer is reported.
 */
export const createPollReporter = () => {
  const host = getTriggerCheckpoint();
  let previous = 0;
  let poll: TPollAnswers;
  const startPoll = () => {
    // late answers to requests of the poll before do not count for this one
    poll = {};
    if (host) polls.set(host, poll);
  };
  if (host?.reportPoll) listen();
  startPoll();
  const report = (state: number) => {
    if (previous === state) return;
    previous = state;
    try {
      host?.reportPoll?.(state);
    } catch {
      // A broken logging sink must not stop delivery or cause a second delivery.
    }
  };

  return {
    failed(error: unknown) {
      const status = requestStatus(error) ?? poll.failed;
      startPoll();
      report(status === 0 ? -1 : (status ?? -2));
    },
    recovered() {
      startPoll();
      report(0);
    },
  };
};

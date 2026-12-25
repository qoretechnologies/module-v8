// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { runWithTriggerCheckpoint } from '../../global/helpers/trigger-checkpoint';
import { throughHost } from './through-host';

/** The outcome of one single poll. */
export interface IPollResult {
  /** the events that a stored position covers: these are the ones that the host returns */
  events: any[];
  /** every event that the trigger emitted */
  emitted: any[];
  more?: boolean;
  error?: unknown;
  /** how often the trigger stored its position */
  stores: number;
}

/**
 * Stands in for the host of single polls: it keeps the position between them, hands it over as the real host does
 * (see {@link throughHost}), and returns only events that a stored position covers.
 */
export class PollHost {
  position: any;

  /** Changes the position before the trigger reads it, or fails. */
  read: (position: any) => any = (position) => position;

  /** Stores the position, or fails. */
  store: (position: any) => void = (position) => {
    this.position = position;
  };

  async poll(
    run: (update: (event: any) => void, should_stop: () => boolean) => unknown,
    request: { max_events?: number; since?: any } = {}
  ): Promise<IPollResult> {
    const result: IPollResult = { events: [], emitted: [], stores: 0 };
    const stored = throughHost(this.position);

    const checkpoint = {
      get: () => this.read(stored),
      set: (position: any, more?: boolean) => {
        this.store(position);
        ++result.stores;
        result.more = more;
        result.events = [...result.emitted];
      },
      poll: { max_events: 100, ...request },
    };

    try {
      await runWithTriggerCheckpoint(checkpoint, () =>
        run(
          (event) => {
            result.emitted.push(event);
          },
          () => false
        )
      );
    } catch (error) {
      result.error = error;
    }

    return result;
  }
}

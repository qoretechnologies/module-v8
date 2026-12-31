// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAppActionWithEventOrWebhook,
  TQoreAppWithActions,
} from '@qoretechnologies/ts-toolkit';
import {
  ITriggerCheckpoint,
  runWithTriggerCheckpoint,
} from '../../global/helpers/trigger-checkpoint';

export type TItem = Record<string, any>;

/** What a stand-in for a service lists. */
export interface IListing {
  /**
   * Returns one page of the items that the service has now, the oldest one first if there is no `order`.
   *
   * @param size - the size of a page.
   * @param token - asks for a later page; without it, a new poll starts.
   */
  page(size: number, token?: string | null, order?: 'newest'): { items: TItem[]; next?: string };
}

/** A polling trigger and the stand-in for its service. */
export interface IListedTrigger {
  app: (locale: 'en') => TQoreAppWithActions;
  trigger: string;
  options?: TItem;
  /** makes the item with this number; a higher number is created later */
  item: (n: number) => TItem;
  /** the field of the event with the ID */
  key: string;
  /** the ID in the event of the item with this number */
  id: (n: number) => unknown;
  /** answers the requests of the app from now on */
  serve: (listing: IListing) => void;
  /**
   * How many items the trigger listed before its list was changed. With 0, the service does not tell, and everything
   * that is listed in the first poll after the update is taken as known.
   */
  before?: number;
  /** the field of the position that tells one from before the change: the version of the list, if not given */
  version?: 'listVersion' | 'keyVersion';
}

/** The numbers from 1 to `count`. */
export const up = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

/** A time that is later for a higher number. */
export const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

/** Runs a trigger that sees one list of items after the other, and returns the IDs that it reported. */
export const runListedTrigger = async (
  service: IListedTrigger,
  lists: number[][],
  position?: TItem
): Promise<{ reported: unknown[]; position: TItem }> => {
  const trigger = service
    .app('en')
    .actions.find(
      ({ action }) => action === service.trigger
    ) as IQoreAppActionWithEventOrWebhook & {
    event_function: (context: unknown, update: unknown, should_stop: unknown) => Promise<void>;
  };
  const reported: unknown[] = [];
  let state = position;
  let polls = 0;
  let stopped = false;

  // a trigger whose requests fail would go on for ever
  const guard = setTimeout(() => {
    stopped = true;
  }, 3000);

  const checkpoint: ITriggerCheckpoint = {
    get: () => position,
    set: (value) => {
      state = value;
    },
  };

  service.serve({
    page: (size, token, order) => {
      if (!token) {
        polls++;
      }

      const items = lists[Math.min(polls, lists.length) - 1].map(service.item);
      const start = Number(token ?? 0);
      const next = start + size;

      return {
        items: (order === 'newest' ? items.reverse() : items).slice(start, next),
        ...(next < items.length && { next: String(next) }),
      };
    },
  });

  await runWithTriggerCheckpoint(checkpoint, () =>
    trigger.event_function(
      {
        conn_opts: {
          token: 'fixture',
          key: 'fixture',
          shop: 'fixture',
          url: 'https://host.invalid',
          authed_user: { access_token: 'fixture' },
          organization: 'fixture',
          instance_type: 'fixture',
          username: 'fixture',
          password: 'fixture',
          access_key_id: 'fixture',
          secret_access_key: 'fixture',
        },
        opts: service.options ?? {},
      },
      (item: TItem) => {
        reported.push(item[service.key]);
      },
      // asked before each delivery, too: the last list is polled in full at least once
      () => stopped || polls > lists.length + 1
    )
  );
  clearTimeout(guard);
  expect(polls).toBeGreaterThan(lists.length + 1);

  return { reported, position: state as TItem };
};

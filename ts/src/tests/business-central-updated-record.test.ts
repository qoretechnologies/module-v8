// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import businessCentral from '../apps/business-central';
import { day, IListedTrigger, runListedTrigger } from './utils/listed-trigger';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the test fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  // the pause between two pages
  delay: async () => undefined,
}));

afterEach(() => {
  jest.restoreAllMocks();
});

/** The number of a record that was changed at a time. */
const changed = (id: number, time: number) => time * 10_000 + id;

/** Records that were never changed again, the last one first. */
const records = (count: number) => Array.from({ length: count }, (_, i) => changed(i + 1, i + 1));

describe.each(['lastModifiedDateTime', 'systemModifiedAt'])(
  'Business Central "Updated record" of an object with %s',
  (field) => {
    const service: IListedTrigger = {
      app: businessCentral as never,
      trigger: 'updated_record',
      options: { object: 'customers' },
      item: (n) => ({ id: `c-${n % 10_000}`, [field]: day(Math.floor(n / 10_000)) }),
      key: 'id',
      id: (n) => `c-${n % 10_000}`,
      serve: (listing) => {
        jest.spyOn(QorusRequest, 'get').mockImplementation(async ({ params }: any) => {
          const skip = Number(params.$skip);
          const { items } = listing.page(Infinity, skip ? '0' : undefined);
          items.sort((left, right) => (left[field] < right[field] ? 1 : -1));
          return { data: { value: items.slice(skip, skip + Number(params.$top)) } } as never;
        });
      },
    };

    it('reports each change of a record', async () => {
      const { reported } = await runListedTrigger(service, [
        records(20),
        [...records(20).slice(1), changed(1, 30)],
        [...records(20).slice(1), changed(1, 31)],
        [...records(20).slice(2), changed(1, 31), changed(2, 32)],
      ]);
      expect(reported).toEqual(['c-1', 'c-1', 'c-2']);
    });

    it('reports a new record, and nothing without a change', async () => {
      const { reported } = await runListedTrigger(service, [records(60), records(61), records(61)]);
      expect(reported).toEqual(['c-61']);
    });

    it.each([60, 1000, 1100])('reports nothing when some of %i are deleted', async (count) => {
      const rest = records(count).filter((n) => ![3, count - 4].includes(n % 10_000));
      const { reported } = await runListedTrigger(service, [records(count), rest, rest]);
      expect(reported).toEqual([]);
    });

    it('takes the current records as known after a position of an earlier version', async () => {
      const { reported } = await runListedTrigger(
        service,
        [records(3), records(3), [...records(3).slice(1), changed(1, 9)]],
        { version: 1, delivered: ['c-1', 'c-2'] }
      );
      expect(reported).toEqual(['c-1']);
    });

    it('gives the time of the change in the example', async () => {
      service.serve({ page: () => ({ items: [service.item(changed(7, 7))] }) });
      const { actions } = businessCentral('en');
      const { get_example_event_data } = actions.find(
        ({ action }) => action === 'updated_record'
      ) as any;
      const example = await get_example_event_data({
        conn_opts: { token: 'fixture', instance_type: 'fixture' },
        opts: service.options,
      });
      expect(example).toMatchObject({ id: 'c-7', systemModifiedAt: day(7), [field]: day(7) });
    });
  }
);

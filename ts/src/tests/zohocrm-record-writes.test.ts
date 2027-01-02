// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { upsertZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/upsert-records';
import {
  getFirstFailingBatch,
  getNames,
  getWriteCases,
  isRefused,
  StoredRecords,
} from './helpers/record-writes';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const BATCH_SIZE = 100;
const context: any = { conn_opts: { token: 'invented', url: 'https://www.zohoapis.eu' } };
const opts: any = { table: 'Leads' };

/**
 * Zoho CRM's answer to an upsert: an entry for each record, in their order; a refused record has the status "error".
 * If every record was refused, the status of the answer is 400.
 */
const getReply =
  (stored: StoredRecords, allRefused = 400) =>
  (_method: string, _url: string, body: string) => {
    const entries = (JSON.parse(body).data as { Last_Name: string }[]).map(({ Last_Name }) =>
      isRefused(Last_Name)
        ? {
            code: 'INVALID_DATA',
            details: { api_name: 'Email', expected_data_type: 'email' },
            message: 'invalid data',
            status: 'error',
          }
        : {
            code: 'SUCCESS',
            action: 'insert',
            details: { id: stored.add(Last_Name) },
            message: 'record added',
            status: 'success',
          }
    );
    return {
      status: entries.every(({ status }) => status === 'error') ? allRefused : 201,
      body: { data: entries },
    };
  };

const upsert = (names: string[], scenario: object = {}) => {
  const stored = new StoredRecords();
  return service
    .run({ reply: getReply(stored), ...scenario }, () =>
      upsertZohoCrmRecords(context, { Last_Name: names }, opts)
    )
    .then((outcome) => ({ ...outcome, stored }));
};

describe('Zoho CRM: creating or updating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const { result, error, writes, stored } = await upsert(names);
    const refused = names.flatMap((name, i) => (isRefused(name) ? [i + 1] : []));
    const batch = getFirstFailingBatch(names, BATCH_SIZE);

    if (!refused.length) {
      expect(error).toBeUndefined();
      expect(result).toEqual(names.map(() => 'inserted'));
      expect([...stored.names.values()]).toEqual(names);
      return;
    }

    // a refused record ends the call; no later batch is sent
    expect(result).toBeUndefined();
    expect(writes).toHaveLength(Math.ceil(batch[batch.length - 1] / BATCH_SIZE));
    const message = error!.message;
    expect(error!.name).toBe('ZohoCrmError');
    expect(message).toContain('Not all records were written in table Leads: ');
    // the first refused record with Zoho CRM's reason
    expect(message).toContain(
      `record ${refused[0]}: Invalid data type. Expected: email for field: Email`
    );
    const inBatch = refused.filter((place) => batch.includes(place));
    expect(message).toMatch(new RegExp(`; refused: ${getPlaces(inBatch)}(;|$)`));

    // the records that the message names as written are those that the stand-in stored
    const written = batch.filter((place) => !isRefused(names[place - 1]));
    if (written.length) {
      expect(message).toMatch(new RegExp(`; written: ${getPlaces(written)}(;|$)`));
    } else {
      expect(message).not.toContain('; written: ');
    }
    if (batch[0] > 1) {
      expect(message).toContain(`; written before: 1-${batch[0] - 1}`);
    }
    const stored_ = [...stored.names.values()];
    expect(stored_).toEqual(
      names.slice(0, batch[batch.length - 1]).filter((name) => !isRefused(name))
    );
    if (batch[batch.length - 1] < names.length) {
      expect(message).toContain(`; not sent: ${batch[batch.length - 1] + 1}-${names.length}`);
    } else {
      expect(message).not.toContain('not sent');
    }
  });

  it('refuses all records also if Zoho CRM answers a refusal of all of them with a success status', async () => {
    const stored = new StoredRecords();
    const { error } = await service.run({ reply: getReply(stored, 200) }, () =>
      upsertZohoCrmRecords(context, { Last_Name: getNames(2, [1, 2]) }, opts)
    );
    expect(error?.message).toBe(
      'Not all records were written in table Leads: record 1: Invalid data type. Expected: email for field: ' +
        'Email; refused: 1-2'
    );
  });

  it('confirms no record of a request that fails without an entry for each record', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const { error } = await service.run(
      {
        write: (count) => (count === 2 ? 500 : 200),
        reply: getReply(stored),
        answer: () => ({ code: 'INTERNAL_ERROR', message: 'internal error', status: 'error' }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: names }, opts)
    );
    expect(error?.message).toBe(
      `Not all records were written in table Leads: Internal server error. Please contact support.; ` +
        `${BATCH_SIZE + 1}-${BATCH_SIZE + 2}: none of them was confirmed as written; written before: 1-${BATCH_SIZE}`
    );
  });

  it('says that a record is not confirmed if its entry has no status', async () => {
    const { error } = await service.run(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'success', action: 'update', details: { id: '1' } },
              { code: 'SUCCESS' },
            ],
          },
        }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: getNames(3) }, opts)
    );
    // an answer without an entry for each record confirms nothing
    expect(error?.message).toBe(
      'Not all records were written in table Leads: the answer does not have a result for each record; 1-3: none ' +
        'of them was confirmed as written'
    );

    const { error: second } = await service.run(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'success', action: 'update', details: { id: '1' } },
              { code: 'SUCCESS' },
            ],
          },
        }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
    );
    expect(second?.message).toBe(
      'Not all records were written in table Leads: record 2: the answer does not say whether it was written; not ' +
        'confirmed as written: 2; written: 1'
    );
  });

  it('gives "updated" for an updated record, and "verified" if the entry does not say what was done', async () => {
    const { result, error } = await service.run(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'success', action: 'update', details: { id: '1' } },
              { status: 'success', message: 'record updated', details: { id: '2' } },
              { status: 'success', message: 'record added', details: { id: '3' } },
              { status: 'success', details: { id: '4' } },
              { status: 'SUCCESS', action: 'constructor', details: { id: '5' } },
            ],
          },
        }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: getNames(5) }, opts)
    );
    expect(error).toBeUndefined();
    expect(result).toEqual(['updated', 'updated', 'inserted', 'verified', 'verified']);
  });
});

/** The places as the error gives them */
function getPlaces(places: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < places.length; ) {
    let end = i;
    while (end + 1 < places.length && places[end + 1] === places[end] + 1) {
      ++end;
    }
    parts.push(end === i ? `${places[i]}` : `${places[i]}-${places[end]}`);
    i = end + 1;
  }
  return parts.join(', ');
}

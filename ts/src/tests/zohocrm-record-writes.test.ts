// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/create-records';
import { upsertZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/upsert-records';
import {
  expectCreation,
  getFirstFailingBatch,
  getNames,
  getWriteCases,
  isRefused,
  StoredRecords,
} from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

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
      `Not all records were written in table Leads: The service didn't confirm the request. It may have been ` +
        `carried out: check before you send it again. (HTTP status 500); ` +
        `${BATCH_SIZE + 1}-${BATCH_SIZE + 2}: none of them was confirmed as written; written before: 1-${BATCH_SIZE}`
    );
  });

  it.each([500, 503])(
    "confirms no record of a request with a server error in Zoho CRM's own form (%i)",
    async (status) => {
      const { error } = await service.run(
        {
          reply: () => ({
            status,
            body: { code: 'SERVICE_UNAVAILABLE', message: 'try again later', status: 'error' },
          }),
        },
        () => upsertZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
      );
      expect(error?.message).toContain('1-2: none of them was confirmed as written');
      expect(error?.message).not.toContain('refused');
    }
  );

  it('says that the records of a request that Zoho CRM refused as a whole are refused', async () => {
    const { error } = await service.run(
      {
        reply: () => ({
          status: 401,
          body: { code: 'INVALID_TOKEN', message: 'invalid oauth token', status: 'error' },
        }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
    );
    expect(error?.message).toBe(
      'Not all records were written in table Leads: invalid oauth token; refused: 1-2'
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

  it('gives a record whose entry is an internal error as not confirmed', async () => {
    const { error } = await service.run(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'error', code: 'INTERNAL_ERROR', message: 'internal error' },
              { status: 'error', code: 'INVALID_DATA', message: 'invalid data' },
              { status: 'success', action: 'insert', details: { id: '1' } },
            ],
          },
        }),
      },
      () => upsertZohoCrmRecords(context, { Last_Name: getNames(3) }, opts)
    );
    expect(error?.message).toBe(
      'Not all records were written in table Leads: record 1: Internal server error. Please contact support.; ' +
        'refused: 2; not confirmed as written: 1; written: 3'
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

/** Zoho CRM's answer to creating records: as for an upsert, with the ID of each created record */
const getCreateReply =
  (stored: StoredRecords, allRefused = 400) =>
  (_method: string, _url: string, body: string) => {
    const entries = (JSON.parse(body).data as { Last_Name: string }[]).map(({ Last_Name }) =>
      isRefused(Last_Name)
        ? Last_Name.startsWith('bad-duplicate')
          ? {
              code: 'DUPLICATE_DATA',
              details: { api_name: 'Email', id: '99' },
              message: 'duplicate data',
              status: 'error',
            }
          : {
              code: 'MANDATORY_NOT_FOUND',
              details: { api_name: 'Company' },
              message: 'required field not found',
              status: 'error',
            }
        : {
            code: 'SUCCESS',
            details: { id: stored.add(Last_Name), Created_Time: '2027-01-02T10:00:00+01:00' },
            message: 'record added',
            status: 'success',
          }
    );
    return {
      status: entries.every(({ status }) => status === 'error') ? allRefused : 201,
      body: { data: entries },
    };
  };

/** Runs the code against the stand-in; the error of the app has the lists of the records */
const runCreation = async (scenario: IScenario, code: () => unknown) => {
  const outcome = await service.run(scenario, code);
  return { ...outcome, error: outcome.error as any };
};

const create = async (names: string[], scenario: object = {}) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ reply: getCreateReply(stored), ...scenario }, () =>
    createZohoCrmRecords(context, { Last_Name: names }, opts)
  );
  // the error of the app has the properties of its class and the lists of the records
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Zoho CRM: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await create(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    const batch = getFirstFailingBatch(names, BATCH_SIZE);
    expect(outcome.writes).toHaveLength(
      Math.ceil((batch[batch.length - 1] ?? names.length) / BATCH_SIZE)
    );
    if (batch.length) {
      expect(outcome.error.name).toBe('ZohoCrmError');
      expect(outcome.error.message).toContain(
        'Required field not found. Please provide all mandatory fields.'
      );
      expect(outcome.error.errorCode).toBeUndefined();
    } else {
      // the other values of Zoho CRM's answer stay in the result
      expect(outcome.result.Created_Time).toHaveLength(names.length);
    }
  });

  it('refuses also a refusal inside an answer with a success status, for one record', async () => {
    const outcome = await create(getNames(1, [1]), {
      reply: getCreateReply(new StoredRecords(), 200),
    });
    expect(outcome.error?.message).toBe(
      'Only 0 of 1 records were created in table "Leads"; the first failure: record 1: Required field not found. ' +
        'Please provide all mandatory fields.; refused: 1'
    );
    expect(outcome.error.not_created).toEqual([1]);
  });

  it('gives the code of a duplicate record', async () => {
    const outcome = await create(['n1', 'bad-duplicate2', 'n3']);
    expect(outcome.error.errorCode).toBe('DUPLICATE-RECORD');
    expect(outcome.error.message).toContain(
      'record 2: Duplicate value found for field: Email (existing record ID: 99)'
    );
    expect(outcome.error.created.map(({ record }: any) => record)).toEqual([1, 3]);
  });

  it('gives all records of a request that Zoho CRM refused as a whole as not created', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const { error } = await runCreation(
      {
        write: (count) => (count === 2 ? 401 : 200),
        reply: getCreateReply(stored),
        answer: () => ({
          code: 'INVALID_TOKEN',
          details: {},
          message: 'invalid oauth token',
          status: 'error',
        }),
      },
      () => createZohoCrmRecords(context, { Last_Name: names }, opts)
    );
    expect(error.message).toContain(
      'the first failure: record 101: invalid oauth token; refused: 101-102'
    );
    expect(error.created).toHaveLength(BATCH_SIZE);
    expect(error.not_created).toEqual([101, 102]);
  });

  it.each([
    [
      'an internal error',
      500,
      { code: 'INTERNAL_ERROR', message: 'internal error', status: 'error' },
    ],
    ['an answer that is no JSON', 502, undefined],
    [
      "a server error in Zoho CRM's own form",
      503,
      { code: 'SERVICE_UNAVAILABLE', message: 'try again later', status: 'error' },
    ],
  ])(
    'gives no record of a request that ended with %s as not created',
    async (_name, status, answer) => {
      const stored = new StoredRecords();
      const { error } = await runCreation(
        {
          write: (count) => (count === 2 ? status : 200),
          reply: getCreateReply(stored),
          ...(answer ? { answer: () => answer } : { errorPage: '<html>Bad gateway</html>' }),
        },
        () => createZohoCrmRecords(context, { Last_Name: getNames(BATCH_SIZE + 2) }, opts)
      );
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 101-102'
      );
      expect(error.created).toHaveLength(BATCH_SIZE);
      expect(error.not_created).toEqual([]);
    }
  );

  it('gives no record as created or not created if the answer has no entry for each record', async () => {
    const { error } = await runCreation(
      {
        reply: () => ({
          status: 201,
          body: { data: [{ status: 'success', details: { id: '1' } }] },
        }),
      },
      () => createZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
    );
    expect(error.message).toBe(
      'Only 0 of 2 records were created in table "Leads"; the first failure: record 1: the answer does not have a ' +
        'result for each record; may have been created, look them up before creating them again: 1-2'
    );
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
  });

  // Zoho CRM's documentation does not say that a record with an internal error was not written
  it.each([
    ['an internal error', { status: 'error', code: 'INTERNAL_ERROR', message: 'internal error' }],
    ['a refusal', { status: 'error', code: 'INVALID_DATA', message: 'invalid data' }],
  ])(
    'gives no record as not created if a refusal has an entry for only one of them: %s',
    async (_name, entry) => {
      const reply = () => ({ status: 400, body: { data: [entry] } });
      const { error } = await create(getNames(2), { reply });
      expect(error.created).toEqual([]);
      expect(error.not_created).toEqual([]);
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 1-2'
      );
      const outcome = await upsert(getNames(2), { reply });
      expect(outcome.error!.message).toContain('1-2: none of them was confirmed as written');
      expect(outcome.error!.message).not.toContain('refused:');
    }
  );

  it('keeps the created record of an answer with the status of a refusal', async () => {
    const { error } = await create(getNames(2), {
      reply: () => ({
        status: 400,
        body: {
          data: [
            { status: 'success', code: 'SUCCESS', details: { id: '7' } },
            { status: 'error', code: 'INVALID_DATA', message: 'invalid data' },
          ],
        },
      }),
    });
    expect(error.created).toEqual([{ record: 1, id: '7' }]);
    expect(error.not_created).toEqual([2]);
  });

  it('gives a record whose entry is an internal error as possibly created', async () => {
    const { error } = await runCreation(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'success', details: { id: '1' } },
              { status: 'error', code: 'INTERNAL_ERROR', message: 'internal error', details: {} },
              { status: 'error', code: 'INVALID_DATA', message: 'invalid data', details: {} },
            ],
          },
        }),
      },
      () => createZohoCrmRecords(context, { Last_Name: getNames(3) }, opts)
    );
    expect(error.message).toBe(
      'Only 1 of 3 records were created in table "Leads"; the first failure: record 2: Internal server error. ' +
        'Please contact support.; refused: 3; may have been created, look them up before creating them again: 2; ' +
        'created (record = ID): 1 = 1'
    );
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
  });

  it('gives a record whose entry has no ID as possibly created', async () => {
    const { error } = await runCreation(
      {
        reply: () => ({
          status: 201,
          body: {
            data: [
              { status: 'success', details: { id: '1' } },
              { status: 'success', details: {} },
            ],
          },
        }),
      },
      () => createZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
    );
    expect(error.message).toContain('record 2: the answer does not give the ID of the record');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([]);
  });

  it.each(['', '   '])(
    'gives a record whose entry has a blank ID (%j) as possibly created',
    async (blankId) => {
      const { error } = await runCreation(
        {
          reply: () => ({
            status: 201,
            body: {
              data: [
                { status: 'success', details: { id: '1' } },
                { status: 'success', details: { id: blankId } },
              ],
            },
          }),
        },
        () => createZohoCrmRecords(context, { Last_Name: getNames(2) }, opts)
      );
      expect(error.name).toBe('ZohoCrmError');
      expect(error.message).toContain('record 2: the answer does not give the ID of the record');
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([]);
    }
  );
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

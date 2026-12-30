// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import * as hubspot from '../apps/hubspot/helpers/record-based/constants';
import { createHubspotRecords } from '../apps/hubspot/helpers/record-based/create-records';
import { upsertHubspotRecords } from '../apps/hubspot/helpers/record-based/upsert-records';

const context = { conn_opts: { token: 'made-up' } } as any;
const opts = { table: 'contacts', idProperty: 'email' } as any;
const getRecords = (count: number) => ({
  email: Array.from({ length: count }, (_, i) => `r${i + 1}@example.com`),
});
/** The error of the toolkit's request has HubSpot's answer as its text */
const refuse = (message: string, category: string) =>
  new Error(JSON.stringify({ status: 'error', message, category }));

const calls = [
  ['create', createHubspotRecords, 'created'],
  ['upsert', upsertHubspotRecords, 'written'],
] as const;

describe('HubSpot records in several batches', () => {
  let post: jest.SpyInstance;
  let next: number;
  const getResults = (count: number, extra: object = { new: true }) =>
    Array.from({ length: count }, () => {
      const id = `${++next}`;
      return { id, properties: { email: `r${id}@example.com` }, ...extra };
    });
  const answer = (count: number, extra?: object) => ({
    data: { status: 'COMPLETE', results: getResults(count, extra) },
  });
  const getSizes = () => post.mock.calls.map(([request]) => request.data.inputs.length);

  beforeEach(() => {
    next = 0;
    jest.spyOn(hubspot, 'getHubspotCustomObjectNameToIdMap').mockResolvedValue({});
    post = jest.spyOn(QorusRequest, 'post');
  });

  afterEach(() => jest.restoreAllMocks());

  it('gives the IDs of all created records in their order', async () => {
    post.mockResolvedValueOnce(answer(100)).mockResolvedValueOnce(answer(1));
    const result: any = await createHubspotRecords(context, getRecords(101), opts);
    expect(result.id).toEqual(Array.from({ length: 101 }, (_, i) => `${i + 1}`));
    expect(result.email).toEqual(getRecords(101).email);
    expect(getSizes()).toEqual([100, 1]);
  });

  it('gives a result for each record of an upsert', async () => {
    post.mockResolvedValueOnce({
      data: {
        results: [
          { id: '1', new: true },
          { id: '2', new: false },
        ],
      },
    });
    expect(await upsertHubspotRecords(context, getRecords(2), opts)).toEqual([
      'inserted',
      'updated',
    ]);
  });

  it('takes the result of an upsert by the value that identifies the record', async () => {
    const getResult = (email: string, isNew: boolean) => ({
      id: '1',
      new: isNew,
      properties: { email },
    });
    const records = { email: ['A@example.com', 'b@example.com', '+1 (2) 3'] };
    post.mockResolvedValueOnce({
      data: {
        results: [
          getResult('b@example.com', true),
          getResult('123', true),
          getResult('a@example.com', false),
        ],
      },
    });
    expect(await upsertHubspotRecords(context, records, opts)).toEqual([
      'updated',
      'inserted',
      'verified',
    ]);
  });

  it('keeps the results of different batches apart', async () => {
    const records = getRecords(102);
    // the last record has the value of the first one
    records.email[101] = records.email[0];
    post.mockResolvedValueOnce(answer(100)).mockResolvedValueOnce({
      data: {
        results: [
          { id: '1', new: false, properties: { email: records.email[0] } },
          { id: '101', new: true, properties: { email: records.email[100] } },
        ],
      },
    });
    const kinds: any = await upsertHubspotRecords(context, records, opts);
    expect(kinds).toEqual([...Array(101).fill('inserted'), 'updated']);
  });

  it('does not choose between two different results for one value', async () => {
    const properties = { email: 'r1@example.com' };
    post.mockResolvedValueOnce({
      data: {
        results: [
          { id: '1', new: true, properties },
          { id: '1', new: false, properties },
        ],
      },
    });
    const records = { email: ['r1@example.com', 'R1@example.com'] };
    expect(await upsertHubspotRecords(context, records, opts)).toEqual(['verified', 'verified']);
  });

  describe('upsert with the same identifying value in several records', () => {
    const a = 'a@example.com';
    const b = 'b@example.com';
    const getResult = (id: string, isNew: boolean, email?: string) => ({
      id,
      new: isNew,
      ...(email && { properties: { email } }),
    });
    const upsert = (email: unknown[], results: object[]) => {
      post.mockResolvedValueOnce({ data: { results } });
      return upsertHubspotRecords(context, { email } as any, opts);
    };

    it.each([
      ['one result', [a, a], [getResult('1', true, a)], ['inserted', 'inserted']],
      [
        'two results',
        [a, a],
        [getResult('1', true, a), getResult('1', true, a)],
        ['inserted', 'inserted'],
      ],
      [
        'one result for each value, by the value',
        [a, b, a],
        [getResult('2', true, b), getResult('1', false, a)],
        ['updated', 'inserted', 'updated'],
      ],
      [
        'one result for each value, in the order of the values',
        [a, a, b],
        [getResult('1', false), getResult('2', true)],
        ['updated', 'updated', 'inserted'],
      ],
      [
        'more results than values without the value',
        [a, a, a, b],
        [getResult('1', true), getResult('1', false), getResult('2', false)],
        ['verified', 'verified', 'verified', 'verified'],
      ],
    ])('%s', async (_name, email, results, kinds) => {
      expect(await upsert(email, results)).toEqual(kinds);
      expect(getSizes()).toEqual([email.length]);
    });

    it.each([
      ['fewer results than values', [getResult('1', true, a)]],
      ['two results for one value', [getResult('1', true, a), getResult('1', true, a)]],
    ])('a record without a result is an error: %s', async (_name, results) => {
      await expect(upsert([a, a, b], results)).rejects.toThrow(
        'records 1-3 of 3: the answer does not have a result for each value; ' +
          '1 of 2 different values of email confirmed as written'
      );
    });

    it('more results than records are an error', async () => {
      const results = ['1', '2', '3'].map((id) => getResult(id, true, a));
      await expect(upsert([a, a], results)).rejects.toThrow('does not have a result for each');
    });

    it('a result without an ID confirms nothing', async () => {
      await expect(upsert([a, a, b], [getResult('1', true, a), {}])).rejects.toThrow('1 of 2');
    });

    it.each([
      ['without a value', [undefined, null, '']],
      ['in another case', [a, a.toUpperCase(), b]],
    ])('records %s count each', async (_name, email) => {
      const results = [getResult('1', true), getResult('2', true)];
      await expect(upsert(email, results)).rejects.toThrow(
        'the answer does not have a result for each record; 2 of 3 confirmed as written'
      );
    });

    it('counts the values of each batch', async () => {
      const { email } = getRecords(102);
      email[101] = email[100];
      post.mockResolvedValueOnce(answer(100));
      expect(await upsert(email, [getResult('101', false, email[100])])).toEqual([
        ...Array(100).fill('inserted'),
        'updated',
        'updated',
      ]);
    });

    it('does not move the results of the next batch', async () => {
      const { email } = getRecords(102);
      email[1] = email[0];
      email[101] = email[0];
      // one result for the first two records; the first value again in the second batch
      const results = [...new Set(email.slice(0, 100))].map((v, i) => getResult(`${i}`, true, v));
      post.mockResolvedValueOnce({ data: { results } });
      expect(
        await upsert(email, [getResult('0', false, email[0]), getResult('101', true, email[100])])
      ).toEqual([...Array(101).fill('inserted'), 'updated']);
    });
  });

  it('does not say "updated" if the answer does not say what became of a record', async () => {
    post.mockResolvedValueOnce(answer(2, {}));
    expect(await upsertHubspotRecords(context, getRecords(2), opts)).toEqual([
      'verified',
      'verified',
    ]);
  });

  it.each(calls)(
    '%s: a refused batch ends the call with the reason',
    async (_name, call, action) => {
      post.mockRejectedValue(refuse('Property "x" does not exist', 'VALIDATION_ERROR'));
      await expect(call(context, getRecords(2), opts)).rejects.toThrow(
        `Not all records were ${action} in table contacts: records 1-2 of 2: ` +
          `Property "x" does not exist (VALIDATION_ERROR); none of them was ${action}`
      );
    }
  );

  it.each(calls)('%s: no batch is sent after a refused one', async (_name, call, action) => {
    post
      .mockResolvedValueOnce(answer(100))
      .mockRejectedValueOnce(refuse('refused', 'VALIDATION_ERROR'))
      .mockResolvedValue(answer(50));
    await expect(call(context, getRecords(250), opts)).rejects.toThrow(
      `records 101-200 of 250: refused (VALIDATION_ERROR); none of them was ${action}; ` +
        `records 1-100: ${action} before; records 201-250: not sent`
    );
    expect(getSizes()).toEqual([100, 100]);
  });

  it.each(
    ['VALIDATION_ERROR', 'RATE_LIMITS', 'MISSING_SCOPES'].flatMap((category) =>
      calls.map(([name, call, action]) => [category, name, call, action] as const)
    )
  )('%s, %s: nothing was written', async (category, _name, call, action) => {
    post.mockRejectedValue(refuse('refused', category));
    await expect(call(context, getRecords(2), opts)).rejects.toThrow(
      `records 1-2 of 2: refused (${category}); none of them was ${action}`
    );
  });

  it.each(
    [
      ...['BAD_GATEWAY', 'SERVER_ERROR', 'UNKNOWN', 'INTERNAL_ERROR', 'validation_error', ''].map(
        (category) =>
          [`category "${category}"`, refuse('failed', category), `failed (${category})`] as const
      ),
      [
        'no category',
        new Error('{"status":"error","message":"failed"}'),
        '{"status":"error","message":"failed"}',
      ] as const,
      ['no answer', new Error('fetch failed'), 'fetch failed'] as const,
    ].flatMap(([name, error, reason]) =>
      calls.map(([method, call, action]) => [name, method, error, reason, call, action] as const)
    )
  )(
    '%s, %s: nobody knows whether something was written',
    async (_name, _method, error, reason, call, action) => {
      post.mockRejectedValue(error);
      await expect(call(context, getRecords(2), opts)).rejects.toThrow(
        `records 1-2 of 2: ${reason}; none of them was confirmed as ${action}`
      );
    }
  );

  it('gives the reason as one short line without the token', async () => {
    post.mockRejectedValueOnce(refuse('a\n  made-up token', 'VALIDATION_ERROR'));
    await expect(createHubspotRecords(context, getRecords(1), opts)).rejects.toThrow(
      'record 1 of 1: a *** token (VALIDATION_ERROR); none'
    );
    post.mockRejectedValueOnce(new Error('x'.repeat(201)));
    await expect(createHubspotRecords(context, getRecords(1), opts)).rejects.toThrow(
      `record 1 of 1: ${'x'.repeat(197)}...; none`
    );
  });

  it.each(calls)('%s: an answer with fewer results is an error', async (_name, call, action) => {
    post.mockResolvedValue(answer(2));
    await expect(call(context, getRecords(3), opts)).rejects.toThrow(
      `the answer does not have a result for each record; 2 of 3 confirmed as ${action}`
    );
  });

  it.each(calls)('%s: an answer with errors gives the first one', async (_name, call, action) => {
    post.mockResolvedValue({
      data: {
        status: 'COMPLETE',
        results: getResults(1),
        numErrors: 1,
        errors: [{ message: 'one is wrong', category: 'VALIDATION_ERROR' }],
      },
    });
    await expect(call(context, getRecords(2), opts)).rejects.toThrow(
      `one is wrong (VALIDATION_ERROR); 1 of 2 confirmed as ${action}`
    );
  });

  it.each(calls)('%s: a result without an ID confirms nothing', async (_name, call) => {
    post.mockResolvedValue({ data: { results: [{ id: '1', new: true }, {}] } });
    await expect(call(context, getRecords(2), opts)).rejects.toThrow('1 of 2 confirmed');
  });

  it.each(calls)('%s: an answer without results is an error', async (_name, call) => {
    post.mockResolvedValue({ data: {} });
    await expect(call(context, getRecords(2), opts)).rejects.toThrow('0 of 2 confirmed');
  });
});

// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { BATCH_SIZE } from '../apps/quickbooks/helpers/record-based/constants';
import { createQuickbooksRecords } from '../apps/quickbooks/helpers/record-based/create-records';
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

const context: any = {
  conn_opts: {
    token: 'invented',
    realm_id: 'realm-1',
    instance_type: 'sandbox-quickbooks',
  },
};
const opts: any = { table: 'Customer' };

interface IBatchReqItem {
  bId: string;
  operation: string;
  Customer: { DisplayName: string };
}

/**
 * QuickBooks batch answer: BatchItemResponse with one entry per bId; refused records carry a
 * ValidationFault, accepted records carry the created Customer with its Id.
 */
const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  if (!url.includes('/batch')) {
    return undefined;
  }
  const items = (JSON.parse(body).BatchItemRequest as IBatchReqItem[]) ?? [];
  const responses = items.map((item) => {
    const name = item.Customer.DisplayName;
    if (isRefused(name)) {
      return {
        bId: item.bId,
        Fault: {
          Error: [
            {
              Message: 'Duplicate Name Exists Error',
              Detail: `The name supplied already exists. : ${name}`,
              code: '6240',
            },
          ],
          type: 'ValidationFault',
        },
      };
    }
    return {
      bId: item.bId,
      Customer: {
        Id: stored.add(name),
        DisplayName: name,
        SyncToken: '0',
      },
    };
  });
  return { status: 200, body: { BatchItemResponse: responses } };
};

const run = async (names: string[], scenario: IScenario = {}) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ reply: getReply(stored), ...scenario }, () =>
    createQuickbooksRecords(context, { DisplayName: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('QuickBooks: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE, 'Id');
    const batch = getFirstFailingBatch(names, BATCH_SIZE);
    expect(outcome.writes).toHaveLength(
      Math.ceil((batch[batch.length - 1] ?? names.length) / BATCH_SIZE)
    );
    if (batch.length) {
      expect(outcome.error.name).toBe('QuickbooksRecordError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`The name supplied already exists. : ${first}`);
    } else {
      expect(outcome.result.DisplayName).toEqual(names);
    }
  });

  it('creates all records across multiple batches and aligns out-of-order responses by bId', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 3);
    const outcome = await service.run(
      {
        reply: (method, url, body) => {
          const base = getReply(stored)(method, url, body);
          if (!base) {
            return undefined;
          }
          // reverse item order inside each batch response to verify bId matching
          return {
            status: 200,
            body: {
              BatchItemResponse: [...base.body.BatchItemResponse].reverse(),
            },
          };
        },
      },
      () => createQuickbooksRecords(context, { DisplayName: names }, opts)
    );
    expect(outcome.error).toBeUndefined();
    expect(outcome.writes).toHaveLength(2);
    expect(outcome.result.DisplayName).toEqual(names);
    expect(outcome.result.Id).toHaveLength(names.length);
    (outcome.result.Id as string[]).forEach((id, i) => expect(stored.names.get(id)).toBe(names[i]));
  });

  it('marks all records of a whole-request 4xx Fault refusal as not created and preserves earlier batches', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const { error, writes } = await service.run(
      {
        write: (count) => (count === 2 ? 401 : 200),
        reply: getReply(stored),
        answer: () => ({
          Fault: {
            Error: [
              {
                Message: 'ApplicationAuthenticationFailed',
                Detail: 'AuthenticationFailed',
                code: '3200',
              },
            ],
            type: 'AuthenticationFault',
          },
        }),
      },
      () => createQuickbooksRecords(context, { DisplayName: names }, opts)
    );
    expect(writes).toHaveLength(2);
    expect((error as any).name).toBe('QuickbooksRecordError');
    expect(error!.message).toContain(
      `the first failure: record ${BATCH_SIZE + 1}: AuthenticationFailed; refused: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`
    );
    expect((error as any).created).toHaveLength(BATCH_SIZE);
    expect((error as any).not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
  });

  it('marks all records of a whole-request 4xx non-Fault refusal as not created', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const { error, writes } = await service.run(
      {
        write: (count) => (count === 2 ? 403 : 200),
        reply: getReply(stored),
        errorPage: '<html>Forbidden</html>',
      },
      () => createQuickbooksRecords(context, { DisplayName: names }, opts)
    );
    expect(writes).toHaveLength(2);
    expect((error as any).name).toBe('QuickbooksRecordError');
    expect((error as any).created).toHaveLength(BATCH_SIZE);
    expect((error as any).not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
  });

  it.each([
    [
      'a 500 server error',
      500,
      {
        Fault: {
          Error: [{ Message: 'Internal Error', Detail: 'System failure', code: '10000' }],
          type: 'SystemFault',
        },
      },
      undefined,
    ],
    ['a 502 HTML error page', 502, undefined, '<html>Bad gateway</html>'],
    ['a 408 timeout status', 408, undefined, '<html>Request Timeout</html>'],
    // a fault of a type that refuses, with a server error status: the status decides
    ...[500, 503].map((status) => [
      `a ${status} with a ValidationFault`,
      status,
      {
        Fault: {
          Error: [{ Message: 'Invalid value', Detail: 'the name is not valid', code: '2050' }],
          type: 'ValidationFault',
        },
      },
      undefined,
    ]),
  ] as [string, number, object | undefined, string | undefined][])(
    'marks no record of a batch that ended with %s as not created',
    async (_label, status, body, errorPage) => {
      const stored = new StoredRecords();
      const names = getNames(BATCH_SIZE + 2);
      const { error, writes } = await service.run(
        {
          write: (count) => (count === 2 ? status : 200),
          reply: getReply(stored),
          ...(body ? { answer: () => body } : {}),
          ...(errorPage ? { errorPage } : {}),
        },
        () => createQuickbooksRecords(context, { DisplayName: names }, opts)
      );
      expect(writes).toHaveLength(2);
      expect((error as any).name).toBe('QuickbooksRecordError');
      expect(error!.message).toContain(
        `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`
      );
      expect((error as any).created).toHaveLength(BATCH_SIZE);
      expect((error as any).not_created).toEqual([]);
    }
  );

  it.each(['close', 'garble', 'empty'] as const)(
    'marks no record of a batch that ended with %s as not created and sends no further batch',
    async (writeOutcome) => {
      const stored = new StoredRecords();
      const names = getNames(BATCH_SIZE * 2 + 2);
      const { error, writes } = await service.run(
        {
          write: (count) => (count === 2 ? writeOutcome : 200),
          reply: getReply(stored),
        },
        () => createQuickbooksRecords(context, { DisplayName: names }, opts)
      );
      expect(writes).toHaveLength(2);
      expect((error as any).name).toBe('QuickbooksRecordError');
      expect(error!.message).toContain(
        `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE * 2}`
      );
      expect((error as any).created).toHaveLength(BATCH_SIZE);
      expect((error as any).not_created).toEqual([BATCH_SIZE * 2 + 1, BATCH_SIZE * 2 + 2]);
    }
  );

  it('marks a batch item with SystemFault as possibly created while sibling items keep their outcome', async () => {
    const { error } = await run(getNames(3), {
      reply: () => ({
        status: 200,
        body: {
          BatchItemResponse: [
            { bId: 'create_0', Customer: { Id: '1', DisplayName: 'n1' } },
            {
              bId: 'create_1',
              Fault: {
                Error: [
                  {
                    Message: 'System Error',
                    Detail: 'An application error has occurred',
                    code: '10000',
                  },
                ],
                type: 'SystemFault',
              },
            },
            {
              bId: 'create_2',
              Fault: {
                Error: [
                  { Message: 'Validation Error', Detail: 'Invalid DisplayName', code: '2020' },
                ],
                type: 'ValidationFault',
              },
            },
          ],
        },
      }),
    });
    expect(error.name).toBe('QuickbooksRecordError');
    expect(error.message).toBe(
      'Only 1 of 3 records were created in table "Customer"; the first failure: record 2: ' +
        'An application error has occurred; refused: 3; may have been created, look them up before creating them again: 2; ' +
        'created (record = ID): 1 = 1'
    );
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
  });

  it('marks records missing from BatchItemResponse or missing Id as possibly created', async () => {
    const { error: missingEntry } = await run(getNames(2), {
      reply: () => ({
        status: 200,
        body: {
          BatchItemResponse: [{ bId: 'create_0', Customer: { Id: '1', DisplayName: 'n1' } }],
        },
      }),
    });
    expect(missingEntry.message).toContain(
      'record 2: the answer does not have a result for the record'
    );
    expect(missingEntry.created).toEqual([{ record: 1, id: '1' }]);
    expect(missingEntry.not_created).toEqual([]);

    const { error: missingId } = await run(getNames(2), {
      reply: () => ({
        status: 200,
        body: {
          BatchItemResponse: [
            { bId: 'create_0', Customer: { Id: '1', DisplayName: 'n1' } },
            { bId: 'create_1', Customer: { DisplayName: 'n2' } },
          ],
        },
      }),
    });
    expect(missingId.message).toContain('record 2: the answer does not give the ID of the record');
    expect(missingId.created).toEqual([{ record: 1, id: '1' }]);
    expect(missingId.not_created).toEqual([]);

    const { error: blankId } = await run(getNames(2), {
      reply: () => ({
        status: 200,
        body: {
          BatchItemResponse: [
            { bId: 'create_0', Customer: { Id: '1', DisplayName: 'n1' } },
            { bId: 'create_1', Customer: { Id: '   ', DisplayName: 'n2' } },
          ],
        },
      }),
    });
    expect(blankId.message).toContain('record 2: the answer does not give the ID of the record');
    expect(blankId.created).toEqual([{ record: 1, id: '1' }]);
    expect(blankId.not_created).toEqual([]);

    const { error: malformed } = await run(getNames(2), {
      reply: () => ({
        status: 200,
        body: { unexpected: true },
      }),
    });
    expect(malformed.message).toContain(
      'record 1: the answer does not have a result for each record'
    );
    expect(malformed.created).toEqual([]);
    expect(malformed.not_created).toEqual([]);
  });

  it.each([
    ['null Error entry', { Error: [null] }],
    ['empty Error object', { Error: [{}] }],
    ['empty Error array', { Error: [] }],
  ])(
    'marks a batch item with malformed Fault (%s) as possibly created',
    async (_label, badFault) => {
      const { error } = await run(getNames(2), {
        reply: () => ({
          status: 200,
          body: {
            BatchItemResponse: [
              { bId: 'create_0', Customer: { Id: '1', DisplayName: 'n1' } },
              { bId: 'create_1', Fault: badFault },
            ],
          },
        }),
      });
      expect(error.name).toBe('QuickbooksRecordError');
      expect(error.message).toContain('record 2: the answer has a malformed error');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([]);
    }
  );

  it('marks all records of a whole-request 400 with malformed Fault as possibly created', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const { error, writes } = await service.run(
      {
        write: (count) => (count === 2 ? 400 : 200),
        reply: getReply(stored),
        answer: () => ({ Fault: { Error: [null] } }),
      },
      () => createQuickbooksRecords(context, { DisplayName: names }, opts)
    );
    expect(writes).toHaveLength(2);
    expect((error as any).name).toBe('QuickbooksRecordError');
    expect(error!.message).toContain(
      `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`
    );
    expect((error as any).created).toHaveLength(BATCH_SIZE);
    expect((error as any).not_created).toEqual([]);
  });
});

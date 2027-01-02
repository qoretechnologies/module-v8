// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  getRecordPlaces,
  isUsableCreatedId,
  NotSentError,
  RecordCreation,
  startWrite,
} from '../global/helpers/record-creation';

class AppError extends Error {
  constructor(
    message: string,
    readonly errorCode?: string
  ) {
    super(message);
    this.name = 'AppError';
  }
}

const finish = (creation: RecordCreation, code?: string) => {
  try {
    return { ids: creation.finish(AppError, code) };
  } catch (error) {
    return { error: error as AppError & { created: unknown; not_created: unknown } };
  }
};

describe('RecordCreation', () => {
  it('gives the IDs in the order of the records, whatever the order in which they are told', () => {
    const creation = new RecordCreation('t', 3);
    creation.created(3, 'c');
    creation.created(1, 7);
    creation.created(2, 'b');
    expect(creation.failed).toBe(false);
    expect(finish(creation)).toEqual({ ids: [7, 'b', 'c'] });
  });

  it('gives no IDs for no records', () => {
    expect(finish(new RecordCreation('t', 0))).toEqual({ ids: [] });
  });

  it('throws the error of the app with the created and the refused records', () => {
    const creation = new RecordCreation('t', 3);
    creation.created(1, 'id-a');
    creation.refused(2, 'Validation\n  error:   refused');
    creation.created(3, 7);
    expect(creation.failed).toBe(true);
    const { error } = finish(creation, 'DUPLICATE-RECORD');
    expect(error).toBeInstanceOf(AppError);
    expect(error!.errorCode).toBe('DUPLICATE-RECORD');
    expect(error!.message).toBe(
      'Only 2 of 3 records were created in table "t"; the first failure: record 2: Validation error: refused; ' +
        'refused: 2; created (record = ID): 1 = id-a, 3 = 7'
    );
    expect(error!.created).toEqual([
      { record: 1, id: 'id-a' },
      { record: 3, id: 7 },
    ]);
    expect(error!.not_created).toEqual([2]);
  });

  it('gives the records that were not told as not sent, and those without a result as possibly created', () => {
    const creation = new RecordCreation('t', 6);
    creation.created(1, '1');
    creation.notConfirmed(2, 'time limit');
    creation.refused(3, '');
    const { error } = finish(creation);
    expect(error!.message).toBe(
      'Only 1 of 6 records were created in table "t"; the first failure: record 2: time limit; refused: 3; ' +
        'not sent: 4-6; may have been created, look them up before creating them again: 2; created (record = ID): 1 = 1'
    );
    // a record that may exist is in neither list
    expect(error!.created).toEqual([{ record: 1, id: '1' }]);
    expect(error!.not_created).toEqual([3, 4, 5, 6]);
  });

  it('names the reason of the refusal with a placeholder if there is none', () => {
    const creation = new RecordCreation('t', 1);
    creation.refused(1, undefined);
    expect(finish(creation).error!.message).toBe(
      'Only 0 of 1 records were created in table "t"; the first failure: record 1: no reason given; refused: 1'
    );
  });

  it('cuts a long reason and lists at most 20 created records in the text, all in "created"', () => {
    const creation = new RecordCreation('t', 30);
    for (let record = 1; record < 30; ++record) {
      creation.created(record, `id-${record}`);
    }
    creation.refused(30, 'x'.repeat(500));
    const { error } = finish(creation);
    expect(error!.message).toContain(
      `record 30: ${'x'.repeat(197)}...; refused: 30; created (record = ID): 1 = id-1`
    );
    expect(error!.message).toMatch(/, 20 = id-20 and 9 more$/);
    expect(error!.created).toHaveLength(29);
  });

  it('throws if not every record was told, also without a failure, and gives those as possibly created', () => {
    const creation = new RecordCreation('t', 3);
    creation.created(1, 'a');
    expect(creation.failed).toBe(false);
    const { error } = finish(creation);
    // without a failure, the app had no reason not to send them
    expect(error!.message).toBe(
      'Only 1 of 3 records were created in table "t"; the service gave no result for some records; may have been ' +
        'created, look them up before creating them again: 2-3; created (record = ID): 1 = a'
    );
    expect(error!.created).toEqual([{ record: 1, id: 'a' }]);
    expect(error!.not_created).toEqual([]);
  });

  it('throws with every record created if something failed afterwards', () => {
    const creation = new RecordCreation('t', 2);
    creation.created(1, 'a');
    creation.created(2, 'b');
    creation.afterwards('reading\n the records back failed');
    creation.afterwards('a second one is not given');
    expect(creation.failed).toBe(true);
    const { error } = finish(creation);
    expect(error!.message).toBe(
      'All 2 records were created in table "t"; afterwards: reading the records back failed; ' +
        'created (record = ID): 1 = a, 2 = b'
    );
    expect(error!.not_created).toEqual([]);
  });

  it('gives what failed afterwards after the first failure', () => {
    const creation = new RecordCreation('t', 2);
    creation.created(1, 'a');
    creation.refused(2, 'no');
    creation.afterwards('reading failed');
    expect(finish(creation).error!.message).toBe(
      'Only 1 of 2 records were created in table "t"; the first failure: record 2: no; afterwards: reading failed; ' +
        'refused: 2; created (record = ID): 1 = a'
    );
  });

  it('gives the records after a failure afterwards as not sent', () => {
    const creation = new RecordCreation('t', 3);
    creation.created(1, 'a');
    creation.afterwards('reading failed');
    const { error } = finish(creation);
    expect(error!.message).toBe(
      'Only 1 of 3 records were created in table "t"; afterwards: reading failed; not sent: 2-3; ' +
        'created (record = ID): 1 = a'
    );
    expect(error!.not_created).toEqual([2, 3]);
  });

  it.each([0, 3, 1.5, NaN])('refuses the place %p of a record that is not given', (record) => {
    const creation = new RecordCreation('t', 2);
    expect(() => creation.created(record, 'a')).toThrow(RangeError);
  });

  it('refuses a second result for the same record', () => {
    const creation = new RecordCreation('t', 2);
    creation.created(1, 'a');
    expect(() => creation.refused(1, 'no')).toThrow('the result of record 1 was already given');
    expect(() => creation.notConfirmed(1, 'no')).toThrow(RangeError);
  });

  it('accepts a 1,000-character ID in created()', () => {
    const id = 'a'.repeat(1000);
    const creation = new RecordCreation('t', 1);
    creation.created(1, id);
    expect(creation.failed).toBe(false);
    expect(finish(creation)).toEqual({ ids: [id] });
  });

  it.each(['', ' ', '  \t\n ', 'a'.repeat(1001), NaN, Infinity, -Infinity])(
    'turns an unusable ID %p in created() into notConfirmed and sets failed immediately',
    (badId) => {
      const creation = new RecordCreation('t', 3);
      creation.created(1, 'ok-1');
      creation.created(2, badId);
      expect(creation.failed).toBe(true);
      const { error } = finish(creation);
      expect(error).toBeInstanceOf(AppError);
      expect(error!.created).toEqual([{ record: 1, id: 'ok-1' }]);
      expect(error!.not_created).toEqual([3]);
      expect(error!.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
    }
  );
});

describe('getRecordPlaces', () => {
  it.each([
    [[], ''],
    [[1], '1'],
    [[1, 2, 3, 5], '1-3, 5'],
    [[7, 2, 1, 3], '1-3, 7'],
    [[1, 3, 5], '1, 3, 5'],
  ])('%j', (places, text) => {
    expect(getRecordPlaces(places)).toBe(text);
  });
});

describe('isUsableCreatedId', () => {
  it.each([0, 1, 42, 'a', '1', ' rec-1 ', 'a'.repeat(1000)])('accepts %p', (id) => {
    expect(isUsableCreatedId(id)).toBe(true);
  });

  it.each([
    '',
    ' ',
    '  \t\n ',
    'a'.repeat(1001),
    NaN,
    Infinity,
    -Infinity,
    null,
    undefined,
    true,
    false,
    {},
    [],
  ])('rejects %p', (id) => {
    expect(isUsableCreatedId(id)).toBe(false);
  });
});

describe('startWrite', () => {
  it('gives the answer of the request', async () => {
    await expect(startWrite(async () => 'answer')).resolves.toBe('answer');
  });

  it('gives an error that was raised before the request was sent as a NotSentError', async () => {
    const cause = new TypeError('no JSON form');
    const error = await startWrite(() => {
      throw cause;
    }).catch((e) => e);
    expect(error).toBeInstanceOf(NotSentError);
    expect(error).toMatchObject({ message: 'no JSON form', cause });
  });

  it('gives the error of a request that was sent as it is', async () => {
    const error = new Error('no answer');
    await expect(startWrite(() => Promise.reject(error))).rejects.toBe(error);
  });

  it('tells a record that was not sent from one without an answer', () => {
    const creation = new RecordCreation('t', 4);
    creation.created(1, 'a');
    creation.sendFailed(2, new NotSentError('no JSON form'), 'not used');
    creation.sendFailed(3, new Error('no answer'));
    creation.sendFailed(4, new Error('no answer'), 'the text of the app');
    const { error } = finish(creation);
    expect(error!.not_created).toEqual([2]);
    expect(error!.message).toContain('the first failure: record 2: no JSON form; refused: 2; may');
  });
});

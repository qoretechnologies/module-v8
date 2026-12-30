// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Monday can refuse a change with HTTP status 200 and an error in the answer: the actions that delete, archive or move
 * an item must not take such an answer for a success.
 */

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { ArchiveMondayRecord, DeleteMondayRecord, MoveMondayRecord } from '../apps/monday/actions';

const TOKEN = 'made-up-login';
const ITEM = { id: '7', name: 'An item' };

const ROWS: [string, any, string, string][] = [
  ['delete', DeleteMondayRecord, 'delete_item', 'deleted'],
  ['archive', ArchiveMondayRecord, 'archive_item', 'archived'],
  ['move', MoveMondayRecord, 'move_item_to_group', 'moved'],
];

afterEach(() => {
  jest.restoreAllMocks();
});

/** The answers have the forms of Monday's documentation of errors */
const NO_RIGHT = 'User unauthorized to perform action';
const getErrors = (field: string) => [
  {
    message: NO_RIGHT,
    locations: [{ line: 3, column: 7 }],
    path: [field],
    extensions: { code: 'UserUnauthorizedException', error_data: {}, status_code: 403 },
  },
];

describe.each(ROWS)('Monday %s', (name, action, field, change) => {
  const text = `Action "${name} record": Monday did not confirm that the item was ${change}: `;

  /** Calls the action with the given answer of the service */
  const run = (answer: unknown) => {
    const post = jest.spyOn(QorusRequest, 'post').mockResolvedValue({ status: 200, data: answer });
    const result = action.api_function(
      { record_id: '7', destination_group_id: 'done' },
      undefined,
      { conn_opts: { token: TOKEN } }
    );
    return { post, result };
  };

  const getError = async (answer: unknown): Promise<Error> => {
    const { post, result } = run(answer);
    const error = await result.then(
      () => undefined,
      (err: Error) => err
    );
    expect(error).toBeInstanceOf(Error);
    // a refused change is not sent again
    expect(post).toHaveBeenCalledTimes(1);
    return error as Error;
  };

  it('returns the item of an answer that confirms the change', async () => {
    const { post, result } = run({ data: { [field]: ITEM } });
    await expect(result).resolves.toEqual(ITEM);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('returns the item if only another part of the answer has an error', async () => {
    const item = { id: '7', name: null };
    const errors = [{ message: 'Name not available', path: [field, 'name'] }];
    await expect(run({ data: { [field]: item }, errors }).result).resolves.toEqual(item);
  });

  it.each([
    ['an empty list as data', { data: [], errors: getErrors(field), account_id: 123456 }],
    ['an empty field in the data', { data: { [field]: null }, errors: getErrors(field) }],
    ['null as data', { data: null, errors: getErrors(field) }],
    ['no data', { errors: getErrors(field) }],
    [
      'the older form',
      {
        error_code: 'UserUnauthorizedException',
        status_code: 403,
        error_message: NO_RIGHT,
        error_data: {},
        account_id: 123456,
      },
    ],
  ])('ends with the reason of the service: %s', async (_label, answer) => {
    const error = await getError(answer);
    expect(error.name).toBe('MondayError');
    expect(error.message).toBe(text + NO_RIGHT);
  });

  it.each([
    ['empty data', { data: { [field]: null } }],
    ['no field of the change', { data: {} }],
    ['an item without an ID', { data: { [field]: { name: 'An item' } } }],
    ['an error without a message', { data: { [field]: null }, errors: [{}] }],
  ])('ends with an error if the answer does not confirm the change: %s', async (_label, answer) => {
    const error = await getError(answer);
    expect(error.message).toBe(`${text}the service gave no reason`);
  });

  it('gives neither the login nor the whole answer in the error', async () => {
    const error = await getError({
      data: { [field]: null },
      errors: [
        { message: `Token ${TOKEN}\nrefused`, extensions: { details: 'more-of-the-answer' } },
        { message: 'x'.repeat(500) },
      ],
      account_id: 4711,
    });
    expect(error.message).toContain('Token *** refused; xxx');
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toMatch(/more-of-the-answer|4711|\n/);
    expect(error.message.length).toBeLessThan(320);
  });
});

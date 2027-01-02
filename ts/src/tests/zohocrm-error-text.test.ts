// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { extractZohoCrmErrorMessage } from '../apps/zohocrm/helpers/extract-error';

/** The error of a request to Zoho CRM, as the client library gives it: the message is the body of the answer */
const errorOf = (...data: Array<Record<string, unknown>>) =>
  ({ message: JSON.stringify({ data }) }) as Parameters<typeof extractZohoCrmErrorMessage>[0];

describe('the text of an error of Zoho CRM', () => {
  test.each([
    ['LIMIT_EXCEEDED', undefined, 'Operation limit exceeded. Maximum 100 records per API call.'],
    [
      'INVALID_DATA',
      { expected_data_type: 'integer', api_name: 'Age' },
      'Invalid data type. Expected: integer for field: Age',
    ],
    ['INVALID_DATA', undefined, 'Invalid data provided'],
    ['DUPLICATE_DATA', undefined, 'Duplicate data found'],
    ['EXPECTED_FIELD_MISSING', undefined, 'Expected fields are missing'],
  ])('%s with the details %j', (code, details, text) => {
    expect(extractZohoCrmErrorMessage(errorOf({ code, details, message: 'm' }))).toBe(text);
  });

  test.each(['NEW_CODE', 'constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'a code without a text of its own: %s',
    (code) => {
      expect(extractZohoCrmErrorMessage(errorOf({ code, message: 'refused' }))).toBe('refused');
      expect(extractZohoCrmErrorMessage(errorOf({ code }))).toBe(code);
    }
  );

  // the text is the answer of the service, if no entry of it says anything
  test.each([
    [[]],
    [[{}]],
    [[null]],
    [['text', 5, [], { code: '', message: '' }, { code: {}, message: [] }]],
  ])('errors without a code and a message: %j', (data) => {
    const message = JSON.stringify({ data });
    expect(extractZohoCrmErrorMessage({ message })).toBe(message);
    expect(extractZohoCrmErrorMessage({ data } as never)).toBe('The request failed');
  });

  // Zoho CRM answers an error of the whole request with one entry, not with a list
  test.each([
    [
      { code: 'INTERNAL_ERROR', message: 'internal error', status: 'error' },
      'Internal server error. Please contact support.',
    ],
    [
      { code: 'INVALID_TOKEN', details: {}, message: 'invalid oauth token', status: 'error' },
      'invalid oauth token',
    ],
    [{ code: 'INVALID_TOKEN', status: 'error' }, 'INVALID_TOKEN'],
  ])('an error of the whole request: %j', (answer, text) => {
    expect(extractZohoCrmErrorMessage({ message: JSON.stringify(answer) })).toBe(text);
  });

  // an answer that says nothing of its own stays as it is
  test.each([[{}], [{ code: '', message: '' }], [{ status: 'error' }], [[1, 2]]])(
    'an answer without a code and a message: %j',
    (answer) => {
      const message = JSON.stringify(answer);
      expect(extractZohoCrmErrorMessage({ message })).toBe(message);
    }
  );

  test('an error without a text does not show its request', () => {
    const error = { message: '', config: { headers: { Authorization: 'Zoho-oauthtoken secret' } } };
    expect(extractZohoCrmErrorMessage(error as never)).toBe('The request failed');
  });

  test('an entry that says nothing is left out', () => {
    const data = [null, {}, { code: 5 }, { code: 'INVALID_MODULE' }];
    expect(extractZohoCrmErrorMessage({ message: JSON.stringify({ data }) })).toBe(
      '5\n - The specified module name is invalid or not supported'
    );
  });

  test.each([
    ['text', 'Expected fields are missing'],
    [[], 'Expected fields are missing'],
    [[null, {}], 'Expected fields are missing'],
    [[null, { api_name: 'Age' }, { api_name: 'Name' }], 'Expected field(s) missing: Age, Name'],
  ])('the expected fields %j', (expected_fields, text) => {
    expect(
      extractZohoCrmErrorMessage(
        errorOf({ code: 'EXPECTED_FIELD_MISSING', details: { expected_fields } })
      )
    ).toBe(text);
  });

  test('several errors are listed', () => {
    const error = errorOf({ code: 'INVALID_MODULE' }, { code: 'constructor', message: 'two' });
    expect(extractZohoCrmErrorMessage(error)).toBe(
      'The specified module name is invalid or not supported\n - two'
    );
  });
});

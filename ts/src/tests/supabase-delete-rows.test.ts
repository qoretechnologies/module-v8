// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { DeleteSupabaseRows } from '../apps/supabase/actions';
import { SupabaseError } from '../apps/supabase/constants';

const SERVICE = 'https://p1.supabase.co/rest/v1/rows';
const context: any = { conn_opts: { projectId: 'p1', token: 'invented' } };
const rows = [{ id: 2, name: 'b' }];
// the type of an action does not say that this one has a function and options
const action: any = DeleteSupabaseRows;

describe('Supabase "Delete rows"', () => {
  let requests: { method?: string; url: string; body: unknown }[];

  const run = (filter: any): Promise<any> =>
    action.api_function({ tableName: 'rows', filter }, undefined, context);

  beforeEach(() => {
    requests = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
      requests.push({ method: init?.method, url: String(url), body: init?.body });
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const refuses = async (filter: any, message: string) => {
    const error = await run(filter).then(
      () => undefined,
      (e: unknown) => e
    );
    // the requests come first: a deletion that went out says more than a missing error
    expect(requests).toEqual([]);
    expect(error).toBeInstanceOf(SupabaseError);
    expect((error as Error).message).toContain(message);
  };

  describe('sends the filter', () => {
    const value = ' b c&d=%,#(1)';
    const encoded = '+b+c%26d%3D%25%2C%23%281%29';
    const expected: Record<string, string> = {
      eq: `name=eq.${encoded}`,
      neq: `name=neq.${encoded}`,
      gt: `name=gt.${encoded}`,
      gte: `name=gte.${encoded}`,
      lt: `name=lt.${encoded}`,
      lte: `name=lte.${encoded}`,
      like: `name=like.${encoded}`,
      ilike: `name=ilike.${encoded}`,
      in: 'name=in.%28b+c%26d%3D%25%2C%22%23%281%29%22%29',
    };

    it('has a case for every operator of the option', () => {
      const operators = action.options.filter.type.fields.operator.allowed_values;
      expect(operators.map((o: any) => o.value).sort()).toEqual(Object.keys(expected).sort());
    });

    it.each(Object.entries(expected))('with the operator "%s"', async (operator, query) => {
      await expect(run({ field: 'name', operator, value })).resolves.toEqual({
        deleted_count: 1,
        deleted_rows: rows,
      });
      expect(requests).toEqual([
        { method: 'DELETE', url: `${SERVICE}?${query}&select=*`, body: undefined },
      ]);
    });

    it.each([
      ['an empty text', { field: 'name', operator: 'eq', value: '' }, 'name=eq.'],
      ['a text of spaces', { field: 'name', operator: 'eq', value: '  ' }, 'name=eq.++'],
      ['the number 0', { field: 'id', operator: 'gt', value: 0 }, 'id=gt.0'],
      ['the value false', { field: 'done', operator: 'eq', value: false }, 'done=eq.false'],
      ['a list of one', { field: 'id', operator: 'in', value: '2' }, 'id=in.%282%29'],
      ['a list with spaces', { field: 'id', operator: 'in', value: '1, 2 ' }, 'id=in.%281%2C2%29'],
      ['a JSON path', { field: 'data->>a', operator: 'eq', value: 'b' }, 'data-%3E%3Ea=eq.b'],
      ['a part of an option', { field: 'order_id', operator: 'eq', value: '2' }, 'order_id=eq.2'],
      [
        'a list with parentheses',
        { field: 'id', operator: 'in', value: 'a(1), b' },
        'id=in.%28%22a%281%29%22%2Cb%29',
      ],
      [
        'a pattern with text before',
        { field: 'name', operator: 'like', value: 'a%' },
        'name=like.a%25',
      ],
      [
        'a pattern with text between',
        { field: 'name', operator: 'ilike', value: '%a%' },
        'name=ilike.%25a%25',
      ],
      [
        'a pattern with a number',
        { field: 'name', operator: 'like', value: '50%' },
        'name=like.50%25',
      ],
      [
        'a pattern with an asterisk',
        { field: 'name', operator: 'like', value: '*a' },
        'name=like.*a',
      ],
      [
        'a pattern with an underscore',
        { field: 'name', operator: 'like', value: '_a' },
        'name=like._a',
      ],
      [
        'a pattern for a percent sign',
        { field: 'name', operator: 'like', value: '\\%' },
        'name=like.%5C%25',
      ],
      ['a text with a percent sign', { field: 'name', operator: 'eq', value: '%' }, 'name=eq.%25'],
      ['NaN', { field: 'id', operator: 'eq', value: NaN }, 'id=eq.NaN'],
      ['NaN as a text', { field: 'id', operator: 'eq', value: 'nan' }, 'id=eq.nan'],
      ['a text like NaN', { field: 'name', operator: 'neq', value: 'Nana' }, 'name=neq.Nana'],
      ['a text with NaN', { field: 'name', operator: 'neq', value: 'a, nan' }, 'name=neq.a%2C+nan'],
      [
        'a list with NaN',
        { field: 'name', operator: 'in', value: 'Ann,Nan' },
        'name=in.%28Ann%2CNan%29',
      ],
      [
        'a pattern with NaN',
        { field: 'name', operator: 'like', value: 'Nan%' },
        'name=like.Nan%25',
      ],
      [
        'a pattern that is NaN',
        { field: 'name', operator: 'ilike', value: 'nan' },
        'name=ilike.nan',
      ],
      ['the operator "gt" and NaN', { field: 'id', operator: 'gt', value: NaN }, 'id=gt.NaN'],
      ['the operator "gte" and NaN', { field: 'id', operator: 'gte', value: 'NaN' }, 'id=gte.NaN'],
      [
        'the operator "eq" and an infinite value',
        { field: 'id', operator: 'eq', value: '-infinity' },
        'id=eq.-infinity',
      ],
      [
        'the operator "gt" and an infinite value',
        { field: 'id', operator: 'gt', value: Infinity },
        'id=gt.Infinity',
      ],
      [
        'the operator "lt" and an infinite value',
        { field: 'id', operator: 'lt', value: -Infinity },
        'id=lt.-Infinity',
      ],
      [
        'a text like an infinite value',
        { field: 'name', operator: 'neq', value: 'info' },
        'name=neq.info',
      ],
      [
        'a text with quotes',
        { field: 'name', operator: 'eq', value: '"b\\"' },
        'name=eq.%22b%5C%22',
      ],
    ])('with %s', async (_name, filter, query) => {
      await run(filter);
      expect(requests.map(({ url }) => url)).toEqual([`${SERVICE}?${query}&select=*`]);
    });
  });

  describe('sends a field that the service reads as it is', () => {
    it.each([
      'name',
      'Limit',
      'my column-2_$',
      'größe',
      '名前',
      'a b',
      'a  b',
      'a-b',
      'a b-c d',
      '"a "',
      '" a"',
      '"a- b"',
      '"a -b"',
      '" limit "',
      'data->a',
      'data->a->>b',
      'data->0',
      'data->-1->>b c',
      'data->>a-b',
      'data->>"a "',
      'data->>" a"',
      'data->>"a\u00a0"',
      '"a\u00a0"',
      'data->>"a- b"',
      'data->>"a -b"',
      '"data "->>a',
      'data->>a/b@c',
      'data->>"b.c"',
      '"data"->>b',
      '"limit"',
      '"apikey"',
      '"price(eur)"',
      '"other.limit"',
      '"a\\"b"',
      '"data->b.c"',
    ])('%s', async (field) => {
      await run({ field, operator: 'eq', value: '2' });
      expect(requests).toHaveLength(1);
      const parameters = [...new URL(requests[0].url).searchParams];
      expect(parameters).toEqual([
        [field, 'eq.2'],
        ['select', '*'],
      ]);
    });
  });

  describe('sends no request', () => {
    it.each([
      ['no filter', undefined],
      ['null as filter', null],
      ['an empty text as filter', ''],
    ])('with %s', (_name, filter) => refuses(filter, 'Options: filter'));

    it.each([
      ['an empty filter', {}],
      ['a list as filter', []],
      ['a text as filter', 'name=b'],
      ['no field', { operator: 'eq', value: 'b' }],
      ['a field under another key', { column: 'name', operator: 'eq', value: 'b' }],
      ['null as field', { field: null, operator: 'eq', value: 'b' }],
      ['an empty field', { field: '', operator: 'eq', value: 'b' }],
      ['spaces as field', { field: '  ', operator: 'eq', value: 'b' }],
    ])('with %s', (_name, filter) => refuses(filter, 'the filter has no field'));

    it.each([
      ['no operator', { field: 'name', value: 'b' }],
      ['null as operator', { field: 'name', operator: null, value: 'b' }],
      ['an empty operator', { field: 'name', operator: '', value: 'b' }],
      ['spaces as operator', { field: 'name', operator: ' ', value: 'b' }],
    ])('with %s', (_name, filter) => refuses(filter, 'the filter has no operator'));

    it.each(['ne', 'EQ', '=', 'is', 'contains', 'toString'])('with the operator "%s"', (operator) =>
      refuses({ field: 'name', operator, value: 'b' }, `operator "${operator}" is not one of eq,`)
    );

    describe.each(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'in'])(
      'with the operator "%s"',
      (operator) => {
        it.each([
          ['no value', { field: 'name', operator }, 'has no value'],
          ['null', { field: 'name', operator, value: null }, 'has no value'],
          ['a hash', { field: 'name', operator, value: {} }, 'is not a text'],
          ['an empty list', { field: 'name', operator, value: [] }, 'is not a text'],
          ['a list', { field: 'name', operator, value: ['b'] }, 'is not a text'],
        ])('and %s', (_name, filter, message) => refuses(filter, message));
      }
    );

    describe.each(['neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'in'])(
      'with the operator "%s"',
      (operator) => {
        it.each([
          ['an empty value', ''],
          ['spaces as value', ' \t\n'],
        ])('and %s', (_name, value) =>
          refuses(
            { field: 'name', operator, value },
            `value is empty, which only the operator "eq"`
          )
        );
      }
    );

    describe.each(['neq', 'lt', 'lte'])('with the operator "%s"', (operator) => {
      it.each([
        ['NaN', NaN],
        ['the text "NaN"', 'NaN'],
        ['the text " -nan "', ' -nan '],
        ['the text "nan(1)", which is NaN for a "float8" column', 'nan(1)'],
      ])('and %s', (_name, value) =>
        refuses(
          { field: 'id', operator, value },
          `value is NaN (not a number), which the operator "${operator}" can't take`
        )
      );
    });

    it.each([
      ['neq', Infinity],
      ['neq', '-inf'],
      ['gt', -Infinity],
      ['gte', ' -infinity '],
      ['lt', 'Infinity'],
      ['lte', '+inf'],
    ])('with the operator "%s" and the infinite value %j', (operator, value) =>
      refuses(
        { field: 'id', operator, value },
        `value is infinite, so the operator "${operator}" would name nearly every row`
      )
    );

    it.each([',', 'b,', ',b', 'a, ,b'])('with the list "%s"', (value) =>
      refuses({ field: 'name', operator: 'in', value }, 'list of values has an empty entry')
    );

    describe.each(['like', 'ilike'])('with the operator "%s"', (operator) => {
      it.each(['%', '%%', '*', '**', '%*', '_', '__', '%_%', '% %', ' % ', '_ _'])(
        'and the pattern "%s"',
        (value) => refuses({ field: 'name', operator, value }, 'pattern has only wildcards')
      );
    });

    it.each(['a"b', '"a"', '"Smith, John"', 'a("),b', 'a\\b', 'a, b\\', '\\'])(
      'with the list %s',
      (value) =>
        refuses(
          { field: 'name', operator: 'in', value },
          'list of values has a double quote or a backslash'
        )
    );

    it.each([
      ['a second condition', { and: [{ field: 'id', operator: 'gt', value: '5' }] }, 'and'],
      ['a negation', { not: true }, 'not'],
      ['another limit', { limit: 1 }, 'limit'],
      ['a key without a value', { and: undefined }, 'and'],
    ])('with %s beside the filter', (_name, more, key) =>
      refuses(
        { field: 'name', operator: 'eq', value: 'b', ...more },
        `unknown key "${key}"; it can have field, operator, value`
      )
    );

    it.each([
      'select',
      'columns',
      'on_conflict',
      'order',
      'limit',
      'offset',
      'and',
      'or',
      'apikey',
    ])('with a field that the service can take as an option of the request: %s', (field) =>
      refuses(
        { field, operator: 'eq', value: '2' },
        `the name of a column "${field}" has to be in double quotes`
      )
    );

    it.each([
      'price(eur)',
      'price*',
      'a+b',
      'a,b',
      'a:b',
      'a\tb',
      // a no-break space
      'a\u00a0',
      'a\u00a0b',
      // an accent as a character of its own
      'e\u0301',
      'other.name',
      'other.limit',
      'not.and',
      '"other".name',
      '"other".limit',
      'data->b.c',
      'data->>a.limit',
      'data->>a:b',
      'data->>"b"c',
      'data->',
      'data->-a',
      'data->-1-2',
      'data->>""',
      'data>b',
      '-a',
      'a-',
      'a--b',
      'a"b',
      '"a',
      '"a"b',
      '""',
    ])('with a field that the service does not read to its end: %s', (field) =>
      refuses({ field, operator: 'eq', value: 'b' }, `would not read the field "${field}" as it is`)
    );

    it.each([
      ['at the end', 'a '],
      ['at the beginning', ' a'],
      ['at both ends', ' limit '],
      ['behind a "-"', 'a- b'],
      ['before a "-"', 'a -b'],
      ['on both sides of a "-"', 'a - b'],
      ['before "->"', 'data ->a'],
      ['before "->>"', 'data ->>a'],
      ['behind "->"', 'data-> a'],
      ['behind "->>"', 'data->> a'],
      ['at the end of a key', 'data->>a '],
      ['at the end of a key in the path', 'data->a ->>b'],
      ['behind a "-" in a key', 'data->>a- b'],
      ['before a "-" in a key', 'data->>a -b'],
      ['at the end of a number in the path', 'data->0 '],
      ['behind the sign of a number in the path', 'data->- 1'],
      // the service removes them all, not only the space itself
      ['(a tab) at the end of a key', 'data->>a\t'],
      ['(a no-break space) at the end of a key', 'data->>a\u00a0'],
      ['(a no-break space) at the beginning of a key', 'data->>\u00a0a'],
      ['(a no-break space) before "->"', 'data->a\u00a0->b'],
      ['on both sides of "->"', 'data -> a'],
      ['on both sides of "->>"', 'data ->> a'],
    ])('with a space that the service would remove %s: "%s"', (_name, field) =>
      refuses({ field, operator: 'eq', value: 'b' }, `would not read the field "${field}" as it is`)
    );
  });
});

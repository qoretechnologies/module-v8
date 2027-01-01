// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { appsOfThisFile, divide, eachOf, placeOf } from './helpers/test-parts';

describe('The parts of a series of test files', () => {
  const weights = { a: 1, b: 7, c: 3, d: 3, e: 0, f: 2 };

  it.each([1, 2, 3, 6, 8])('have every app exactly once with %d files', (parts) => {
    const shares = divide(weights, parts);
    expect(shares).toHaveLength(parts);
    expect(shares.flat().sort()).toEqual(Object.keys(weights));
  });

  it('have about the same weight, and do not depend on the order of the apps', () => {
    const shares = divide(weights, 2);
    expect(shares).toEqual([
      ['b', 'a', 'e'],
      ['c', 'd', 'f'],
    ]);
    expect(divide(Object.fromEntries(Object.entries(weights).reverse()), 2)).toEqual(shares);
  });

  it('are the files of the series that there are', () => {
    const files = ['x-3.test.ts', 'x.ts', 'x-1.test.ts', 'x-y-2.test.ts', 'xx-2.test.ts'];
    expect(placeOf('x-1.test.ts', files)).toEqual([0, 2]);
    expect(placeOf('x-3.test.ts', files)).toEqual([1, 2]);
    expect(placeOf('x-y-2.test.ts', files)).toEqual([0, 1]);
  });

  it('need a number in the name of the file', () => {
    expect(() => placeOf('x.test.ts', ['x.test.ts'])).toThrow('needs a number');
    expect(() => appsOfThisFile({ a: 1 })).toThrow('test-parts.test.ts is no part of a series');
  });

  const seen: unknown[] = [];
  eachOf(it, [] as string[])('has no test for an empty table', () => {
    throw new Error('this test must not run');
  });
  const rows: [string, number][] = [
    ['a', 1],
    ['b', 2],
  ];
  eachOf(it, rows)('takes the row %s', (name, count) => {
    seen.push([name, count]);
  });
  it('have a test for each row of a table', () => {
    expect(seen).toEqual(rows);
  });
});

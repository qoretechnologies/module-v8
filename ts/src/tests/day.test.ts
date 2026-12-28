// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { findDay, getDay } from '../global/helpers/day';

describe('getDay()', () => {
  it.each([
    ['2026-12-31', '2026-12-31'],
    [' 2026-12-31 ', '2026-12-31'],
    ['20261231', '2026-12-31'],
    ['20261231235959', '2026-12-31'],
    ['2026-12-31 23:59:59', '2026-12-31'],
    ['2026-12-31T23:59:59.999999-05:00', '2026-12-31'],
    ['2025-12-31T23:00:00Z', '2025-12-31'],
    ['1912-06-23', '1912-06-23'],
    ['2028-02-29', '2028-02-29'],
  ])('takes %j', (value, result) => expect(getDay(value, 'Day', Error)).toBe(result));

  it.each(['', 'today', '31.12.2026', '2026-12', '2026-02-29', '2026-13-01', '202612310000', null])(
    'refuses %j',
    (value) => {
      expect(findDay(value)).toBeUndefined();
      expect(() => getDay(value, 'Day', TypeError)).toThrow(
        new TypeError('Day must be a date, for example 2026-12-31')
      );
    }
  );
});

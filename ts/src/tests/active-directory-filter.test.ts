// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getActiveDirectoryFilterString } from '../apps/active-directory/helpers/constants';

it.each([
  ['eq', "surname eq 'O''Neil'"],
  ['ne', "surname ne 'O''Neil'"],
  ['startsWith', "startsWith(surname, 'O''Neil')"],
  ['endsWith', "endsWith(surname, 'O''Neil')"],
  ['ge', "surname ge 'O''Neil'"],
])('writes a quote in the value of a filter with "%s" twice', (operator, filter) => {
  expect(getActiveDirectoryFilterString({ field: 'surname', operator, value: "O'Neil" })).toBe(
    filter
  );
});

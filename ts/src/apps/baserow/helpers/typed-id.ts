// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber } from '../../../global/helpers/path-id';
import { BaserowError } from '../constants';

/** Checks the ID of a row of a table, a whole number from 1 on, before a request; the name is the option's */
export const typedId = (id: unknown, name: string): number => idNumber(id, name, BaserowError);

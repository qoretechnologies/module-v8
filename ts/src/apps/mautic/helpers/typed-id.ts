// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber } from '../../../global/helpers/path-id';
import { MauticError } from '../constants';

/** Checks the ID of an item of Mautic, a whole number from 1 on, before a request; the name is the one of the option */
export const typedId = (id: unknown, name: string): number => idNumber(id, name, MauticError);

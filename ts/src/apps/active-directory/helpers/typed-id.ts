// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { ActiveDirectoryError } from '../constants';

/** Checks the ID of an optional field before a request; there is no ID if the field is not set, or is empty */
export const optionalId = (id: unknown, name: string): string | undefined =>
  id === undefined || id === null || id === '' ? undefined : idText(id, name, ActiveDirectoryError);

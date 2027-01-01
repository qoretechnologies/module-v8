// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { YouTubeError } from '../constants';

/** Checks the form of an ID before a request; the name is the one of the option, for the error */
export const typedId = (id: unknown, name: string): string => idText(id, name, YouTubeError);

/** Checks the ID of an optional field, as typedId() does; there is no ID if the field is not set, or is empty */
export const optionalId = (id: unknown, name: string): string | undefined =>
  id === undefined || id === null || id === '' ? undefined : typedId(id, name);

// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { ZendeskError } from '../constants';

/** Checks the ID of a record of Zendesk before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, ZendeskError);

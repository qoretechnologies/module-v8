// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { CalendlyError } from '../constants';

/** Checks a Calendly ID before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, CalendlyError);

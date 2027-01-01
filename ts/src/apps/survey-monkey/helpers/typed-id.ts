// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { SurveyMonkeyError } from '../constants';

/** Checks the form of an ID before a request; the name is the one of the option, for the error */
export const typedId = (id: unknown, name: string): string => idText(id, name, SurveyMonkeyError);

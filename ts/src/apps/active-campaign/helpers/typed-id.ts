// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber } from '../../../global/helpers/path-id';
import { ActiveCampaignError } from '../constants';

/**
 * Checks the ID of an item of ActiveCampaign, a whole number from 1 on, before a request, and returns it as the text
 * that the service uses; the name is the option's
 */
export const typedId = (id: unknown, name: string): string =>
  `${idNumber(id, name, ActiveCampaignError)}`;

/** Checks the ID of an optional field, as typedId() does; there is no ID if the field is not set, or is empty */
export const optionalId = (id: unknown, name: string): string | undefined =>
  id === undefined || id === null || id === '' ? undefined : typedId(id, name);

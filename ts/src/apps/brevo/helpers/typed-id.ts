// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber, idText } from '../../../global/helpers/path-id';
import { BrevoError } from '../constants';

/** Checks the ID of a company or deal of Brevo before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, BrevoError);

/** Checks an optional ID of Brevo; undefined, null and "" stay unset as on develop */
export const optionalTypedId = (id: unknown, name: string): string | undefined => {
  if (id === undefined || id === null || id === '') {
    return undefined;
  }

  return typedId(id, name);
};

/** Checks an optional list of IDs of Brevo; undefined, null, "" and [] stay as on develop */
export const optionalTypedIds = (ids: unknown, name: string): string[] | undefined => {
  if (ids === undefined || ids === null || ids === '') {
    return undefined;
  }
  if (Array.isArray(ids)) {
    return ids.map((id) => typedId(id, name));
  }

  return [typedId(ids, name)];
};

/** Checks the ID of a contact, list or folder of Brevo, which is a whole number */
export const typedNumber = (id: unknown, name: string): number => idNumber(id, name, BrevoError);

/** The same for an optional ID; undefined, null and "" stay unset */
export const optionalNumber = (id: unknown, name: string): number | undefined =>
  id === undefined || id === null || id === '' ? undefined : typedNumber(id, name);

/** The same for an optional list of IDs; undefined, null and "" stay unset */
export const optionalNumbers = (ids: unknown, name: string): number[] | undefined =>
  ids === undefined || ids === null || ids === ''
    ? undefined
    : (Array.isArray(ids) ? ids : [ids]).map((id) => typedNumber(id, name));

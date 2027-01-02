// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IWriteAnswer } from '../../../../global/helpers/send-write';
import { getEntryText } from '../extract-error';

/**
 * Zoho CRM's result for one record of a request that writes several records, in the order of the records; a refused
 * record has the status "error"
 */
export type TZohoCrmEntry = {
  code?: string;
  action?: string;
  message?: string;
  status?: string;
  details?: any;
};

export const isZohoCrmStatus = (entry: TZohoCrmEntry | undefined, status: string): boolean =>
  typeof entry?.status === 'string' && entry.status.toLowerCase() === status;

/**
 * If Zoho CRM refused the record of this entry: the status "error", except for an internal error of Zoho CRM, after
 * which Zoho CRM's documentation does not say whether the record was written
 */
export const isZohoCrmRefusedEntry = (entry: TZohoCrmEntry | undefined): boolean =>
  isZohoCrmStatus(entry, 'error') && entry?.code !== 'INTERNAL_ERROR';

/**
 * What Zoho CRM answered to a request that writes records, see sendZohoCrmWrite(): the entries of its records, in
 * their order, or the text of its refusal of the whole request.
 *
 * An answer with a status below 500 other than 408 (a server error or no answer throws) has an entry for each record,
 * or refuses the whole request, as an invalid login does; only an internal error of Zoho CRM leaves it open what was
 * written.  An answer with entries gives them, also if they do not fit the request.
 */
export const readZohoCrmWriteAnswer = (
  { response, text, data }: IWriteAnswer,
  size: number
): { entries?: TZohoCrmEntry[]; refusal?: string; unclear?: string } => {
  const entries = data?.data;
  if (response.ok) {
    return { entries };
  }
  if (
    Array.isArray(entries) &&
    entries.length === size &&
    entries.every((entry) => isZohoCrmStatus(entry, 'error'))
  ) {
    // Zoho CRM refused every record, each with its own reason
    return { entries };
  }
  const reason = getEntryText(data) ?? (text.trim() || `HTTP status ${response.status}`);
  return data?.code === 'INTERNAL_ERROR' ? { unclear: reason } : { refusal: reason };
};

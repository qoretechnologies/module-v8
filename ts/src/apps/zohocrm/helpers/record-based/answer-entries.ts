// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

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

/** The answer of an error of a request, which the client library gives as the error's text */
const parseAnswer = (error: any): any => {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!/^[[{]/.test(message)) {
    return undefined;
  }
  try {
    return JSON.parse(message);
  } catch {
    return undefined;
  }
};

/**
 * The entries of an answer with an error status that has an entry for each record of the request: Zoho CRM answers so
 * when it refused every record
 */
export const getZohoCrmRefusalEntries = (error: any, size: number): TZohoCrmEntry[] | undefined => {
  const data = parseAnswer(error)?.data;

  return Array.isArray(data) &&
    data.length === size &&
    data.every((entry) => isZohoCrmStatus(entry, 'error'))
    ? data
    : undefined;
};

/**
 * If the error is Zoho CRM's refusal of a whole request, such as an invalid login: one entry with the status "error";
 * after an internal error of Zoho CRM, or any error without such an answer, nobody knows what was written
 */
export const isZohoCrmRequestRefusal = (error: any): boolean => {
  const answer = parseAnswer(error);

  return (
    !Array.isArray(answer?.data) &&
    isZohoCrmStatus(answer, 'error') &&
    typeof answer.code === 'string' &&
    answer.code !== 'INTERNAL_ERROR'
  );
};

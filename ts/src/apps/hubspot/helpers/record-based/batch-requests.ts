// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { HUBSPOT_APP_NAME, HubspotError } from '../../constants';

/** The greatest number of records in one request */
const BATCH_SIZE = 100;
const MAX_REASON_LENGTH = 200;

/**
 * The categories of errors that HubSpot documents for a request that it refused, so that nothing was written:
 * - VALIDATION_ERROR: https://developers.hubspot.com/docs/api-reference/error-handling
 * - RATE_LIMITS: https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/fetching-data
 * - MISSING_SCOPES: https://developers.hubspot.com/changelog/sweeping-changes-to-2027.03-api-endpoints
 *
 * With any other category, or with none, nobody knows whether the records were written: the request may have failed
 * in the server.  The HTTP status would say more, but the error of the toolkit's request does not have it.
 */
const REFUSALS = new Set(['VALIDATION_ERROR', 'RATE_LIMITS', 'MISSING_SCOPES']);

type THubspotBatchResponse<Result> = {
  data?: {
    results?: Result[];
    numErrors?: number;
    errors?: { message?: string; category?: string }[];
  };
};

/** The records of one request and HubSpot's results for them */
export type THubspotBatch<Result> = { start: number; size: number; results: Result[] };

type THubspotRefusal = { message: string; category: string };

/** HubSpot's own reason in the error of a request, whose text is the whole answer */
const getRefusal = (error: any): THubspotRefusal | undefined => {
  try {
    const { message, category } = JSON.parse(error.message);

    return typeof message === 'string' && typeof category === 'string'
      ? { message, category }
      : undefined;
  } catch {
    return undefined;
  }
};

/** The reason as one short line; it never has the token */
const cleanReason = (text: unknown, token: string): string => {
  const line = String(text).split(token).join('***').replace(/\s+/g, ' ').trim();

  return line.length > MAX_REASON_LENGTH ? `${line.slice(0, MAX_REASON_LENGTH - 3)}...` : line;
};

const getRange = (from: number, to: number) =>
  from === to ? `record ${from}` : `records ${from}-${to}`;

/**
 * Sends records in batches and returns HubSpot's results for each batch
 *
 * HubSpot takes a batch as a whole or refuses it: it gives partial results only if the records have an
 * `objectWriteTraceId`, which this function does not send.  The first batch that fails, or whose answer does not have a
 * result for each record, ends the call with an error that says what became of the records; no other batch is sent.
 *
 * HubSpot does not document what it does with two records of a batch that have the same identifying value: one result
 * for each different value is enough, if these results are for different objects.
 *
 * @param options.action what the request does with a record, for the error's text
 * @param options.isResult checks a result; one that lacks a documented field confirms nothing
 * @param options.identifiers the property that identifies a record, and a key for its value in each of the inputs
 */
export const sendHubspotBatches = async <Result extends { id: string }>(options: {
  token: string;
  path: string;
  table: string;
  action: 'created' | 'written';
  inputs: Record<string, any>[];
  isResult: (result: Result) => boolean;
  identifiers?: { property: string; keys: unknown[] };
}): Promise<THubspotBatch<Result>[]> => {
  const { token, path, table, action, inputs, isResult, identifiers } = options;
  const batches: THubspotBatch<Result>[] = [];

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const batch = inputs.slice(start, start + BATCH_SIZE);
    const end = start + batch.length;

    const fail = (reason: string, outcome: string): never => {
      const parts = [
        `${getRange(start + 1, end)} of ${inputs.length}: ${cleanReason(reason, token)}`,
        outcome,
      ];
      if (start) {
        parts.push(`${getRange(1, start)}: ${action} before`);
      }
      if (end < inputs.length) {
        parts.push(`${getRange(end + 1, inputs.length)}: not sent`);
      }
      throw new HubspotError(
        `Not all records were ${action} in table ${table}: ${parts.join('; ')}`
      );
    };

    let response: THubspotBatchResponse<Result> | undefined;
    try {
      response = await QorusRequest.post<THubspotBatchResponse<Result>>(
        { path, headers: { Authorization: `Bearer ${token}` }, data: { inputs: batch } },
        { endpointId: HUBSPOT_APP_NAME, url: 'https://api.hubapi.com' }
      );
    } catch (error) {
      const refusal = getRefusal(error);
      const isRefused = refusal && REFUSALS.has(refusal.category);
      fail(
        refusal ? `${refusal.message} (${refusal.category})` : `${error.message || error}`,
        `none of them was ${isRefused ? '' : 'confirmed as '}${action}`
      );
    }

    const results = Array.isArray(response?.data?.results) ? response.data.results : [];
    const valid = results.filter((result) => result && isResult(result));
    const values = identifiers && new Set(identifiers.keys.slice(start, end)).size;
    const hasDuplicates = values !== undefined && values < batch.length;
    // with duplicates, two results for the same object confirm one value only
    const confirmed = hasDuplicates ? new Set(valid.map(({ id }) => id)).size : valid.length;
    const needed = hasDuplicates
      ? `${values} different values of ${identifiers?.property}`
      : batch.length;
    const isComplete =
      valid.length === results.length &&
      (results.length === batch.length ||
        (hasDuplicates && results.length < batch.length && confirmed >= values));
    if (!isComplete) {
      const [refused] = response?.data?.errors ?? [];
      fail(
        refused?.message
          ? `${refused.message}${refused.category ? ` (${refused.category})` : ''}`
          : `the answer does not have a result for each ${hasDuplicates ? 'value' : 'record'}`,
        `${confirmed} of ${needed} confirmed as ${action}`
      );
    }
    batches.push({ start, size: batch.length, results });
  }

  return batches;
};

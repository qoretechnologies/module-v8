// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IOdooClient, TOdooDomain, TOdooSearchReadOptions } from '../client';
import { OdooError, OdooOptionError } from '../constants';

/** The definition of a field of an Odoo model, as fields_get() returns it */
export type TOdooFieldDefinition = {
  type: string;
  string?: string;
  relation?: string;
};

export type TOdooFieldDefinitions = Record<string, TOdooFieldDefinition>;

/** A record as the actions and triggers return it (see normalizeOdooRecord()) */
export type TOdooRecord = { id: number; name?: string; state?: string; [field: string]: any };

/** A reference to another record (a many2one field): its ID and its display name */
export type TOdooReference = { id: number; name: string };

const fieldDefinitions = new WeakMap<IOdooClient, Map<string, Promise<TOdooFieldDefinitions>>>();

/**
 * Returns the field definitions of a model, read once for each client
 *
 * The fields of a model differ between Odoo versions and with the installed apps (as `email_cc` of a lead, which
 * Odoo 20 removed), so that reading a field that the server does not have fails the whole request.
 */
export const getOdooFieldDefinitions = (
  client: IOdooClient,
  model: string
): Promise<TOdooFieldDefinitions> => {
  let models = fieldDefinitions.get(client);
  if (!models) {
    models = new Map();
    fieldDefinitions.set(client, models);
  }
  let definitions = models.get(model);
  if (!definitions) {
    definitions = client.getFields(model, ['type', 'string', 'relation']);
    models.set(model, definitions);
    // a failed request is not kept, so that the next call asks again
    definitions.catch(() => models?.delete(model));
  }
  return definitions;
};

/** Returns the fields of a list that a model has on the server, in the order of the list */
export const getOdooAvailableFields = (
  definitions: TOdooFieldDefinitions,
  fields: readonly string[]
): string[] => fields.filter((field) => Object.hasOwn(definitions, field));

/**
 * Converts an Odoo or zoneless ISO date and time ("2026-12-04 17:41:22" or "2026-12-04T17:41:22", always UTC)
 * to ISO 8601 with a trailing "Z" ("2026-12-04T17:41:22Z").
 *
 * A value that already has a time zone offset or is not in that form is returned unchanged.
 */
export const getOdooIsoDateTime = (value: string): string =>
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;

/**
 * Converts a date and time to Odoo's format ("2026-12-04 17:41:22", UTC)
 *
 * @throws OdooError when the value is not a date and time
 */
export const getOdooDateTime = (value: string | Date, option: string): string => {
  const normalized = typeof value === 'string' ? getOdooIsoDateTime(value.trim()) : value;
  const date = normalized instanceof Date ? normalized : new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    throw new OdooError(`the "${option}" option is not a date and time: ${JSON.stringify(value)}`);
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

/**
 * Returns a record as the actions and triggers report it
 *
 * Odoo reports an empty value of any field other than a boolean as `false`; it is returned as null. A reference to
 * another record ([id, "name"]) is returned as { id, name }, and a date and time in ISO 8601 (UTC).
 */
export const normalizeOdooRecord = <T = TOdooRecord>(
  record: Record<string, any>,
  definitions: TOdooFieldDefinitions
): T => {
  const result: Record<string, any> = {};
  for (const [field, value] of Object.entries(record)) {
    const type = definitions[field]?.type;
    if (value === false && type !== 'boolean') {
      result[field] = null;
    } else if (type === 'many2one' && Array.isArray(value)) {
      result[field] = { id: value[0], name: value[1] ?? '' } satisfies TOdooReference;
    } else if (type === 'datetime' && typeof value === 'string') {
      result[field] = getOdooIsoDateTime(value);
    } else {
      result[field] = value;
    }
  }
  return result as T;
};

/** Reads records by ID with the fields of a list that the model has, and returns them normalized */
export const readOdooRecords = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  ids: number[],
  fields: readonly string[]
): Promise<T[]> => {
  if (!ids.length) {
    return [];
  }
  const definitions = await getOdooFieldDefinitions(client, model);
  const records = await client.read(model, ids, getOdooAvailableFields(definitions, fields));
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/** Maximum number of records returned by a single `fetch_all` call */
export const ODOO_FETCH_ALL_MAX_RECORDS = 10_000;

/** Maximum updated records fetched in a single trigger poll cycle; remaining changes continue on the next poll */
export const ODOO_TRIGGER_MAX_ITEMS_PER_POLL = 500;

/**
 * Default overlap lookback (ms) below the trigger watermark to catch long-running Odoo transactions whose
 * `write_date` (transaction start) committed after the watermark had already advanced past it.
 */
export const ODOO_TRIGGER_OVERLAP_MS = 60_000;

/**
 * Builds an Odoo domain for `(write_date, id)` keyset cursor paging:
 * `['|', ['write_date', '>', W], '&', ['write_date', '=', W], ['id', '>', lastId]]`
 * (or `[['write_date', '>=', W]]` when `lastId` is not a number).
 */
export const buildOdooUpdatedCursorDomain = (
  sinceMs: number,
  lastId?: string | number
): unknown[] => {
  const watermark = getOdooDateTime(new Date(sinceMs), 'since');
  if (typeof lastId === 'number' && Number.isInteger(lastId)) {
    return [
      '|',
      ['write_date', '>', watermark],
      '&',
      ['write_date', '=', watermark],
      ['id', '>', lastId],
    ];
  }
  return [['write_date', '>=', watermark]];
};

/**
 * Builds the Odoo overlap sweep domain `[W - overlapMs, W]`, excluding already-confirmed IDs in
 * `seenIdsInWindow` (so quiet polls return `[]` in 1 RPC) and excluding entries at or below
 * `evictedCursor` (so bursts larger than `maxRetainedItems` never redeliver evicted rows).
 */
export const buildOdooOverlapSweepDomain = (
  baseDomain: unknown[],
  sinceMs: number,
  overlapMs: number,
  seenEditsInWindow?: [string | number, number][],
  evictedCursor?: { sinceMs: number; lastId?: string | number }
): unknown[] => {
  const overlapStart = getOdooDateTime(new Date(Math.max(0, sinceMs - overlapMs)), 'overlapStart');
  const watermark = getOdooDateTime(new Date(sinceMs), 'since');
  const evictedDomain =
    evictedCursor !== undefined
      ? buildOdooUpdatedCursorDomain(evictedCursor.sinceMs, evictedCursor.lastId)
      : [];

  // Group seen numeric IDs by their formatted Odoo second (at most ~61 buckets for a 60s window):
  // - at `watermark`: `id not in ids` (since `write_date <= watermark` is already enforced)
  // - before `watermark`: `write_date > tStr OR id not in ids` so a re-edit at `t1 < t2 <= watermark`
  //   is still caught while unchanged rows return [] in 1 RPC on quiet polls.
  const idsBySecond = new Map<string, number[]>();
  for (const [id, timeMs] of seenEditsInWindow ?? []) {
    if (typeof id !== 'number' || !Number.isInteger(id) || !Number.isFinite(timeMs)) {
      continue;
    }
    const tStr = getOdooDateTime(new Date(timeMs), 'seenEdit');
    let bucket = idsBySecond.get(tStr);
    if (!bucket) {
      bucket = [];
      idsBySecond.set(tStr, bucket);
    }
    bucket.push(id);
  }

  const exclusionClauses: unknown[] = [];
  for (const [tStr, ids] of idsBySecond.entries()) {
    if (tStr >= watermark) {
      exclusionClauses.push(['id', 'not in', ids]);
    } else {
      exclusionClauses.push('|', ['write_date', '>', tStr], ['id', 'not in', ids]);
    }
  }

  return [
    ...baseDomain,
    ['write_date', '>=', overlapStart],
    ['write_date', '<=', watermark],
    ...evictedDomain,
    ...exclusionClauses,
  ];
};

/**
 * Searches updated records of an Odoo model for polling triggers using a `(write_date, id)` keyset cursor
 * so same-second bursts larger than `maxPerPoll` never stall, plus an overlap lookback window
 * (`overlapMs`, default 60 s, `[W - overlapMs, W]`) when caught up to catch late-committing transactions
 * (including lower-ID commits in the watermark second `W`).
 *
 * Accepted trade-offs:
 * - Odoo's `write_date` has 1-second resolution, so a second edit to the same record within the same second
 *   as an already-delivered edit is not delivered as a separate event.
 * - Retained overlap state is capped at `ODOO_FETCH_ALL_MAX_RECORDS` (10,000) entries: when more than
 *   10,000 changes fall inside the 60-second overlap window, a late-committing transaction at or below
 *   `evictedCursor` is not delivered by the overlap sweep; integrations that run >10,000-row/minute bulk
 *   imports should reconcile periodically with `list_*` using a `write_date` watermark.
 */
export const searchOdooUpdatedRecordsForTrigger = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  baseDomain: unknown[],
  fields: readonly string[],
  options: {
    sinceMs?: number;
    lastId?: string | number;
    seenEditsInWindow?: [string | number, number][];
    evictedCursor?: { sinceMs: number; lastId?: string | number };
    seedOverlap?: boolean;
    pageSize: number;
    maxPerPoll?: number;
    overlapMs?: number;
    context?: Record<string, unknown>;
  }
): Promise<T[]> => {
  const {
    sinceMs,
    lastId,
    seenEditsInWindow,
    evictedCursor,
    seedOverlap = false,
    pageSize,
    maxPerPoll = ODOO_TRIGGER_MAX_ITEMS_PER_POLL,
    overlapMs = ODOO_TRIGGER_OVERLAP_MS,
    context,
  } = options;
  const searchContext = context ? { context } : {};

  if (sinceMs === undefined) {
    const latest = await searchOdooRecords<T>(client, model, baseDomain, fields, {
      limit: pageSize,
      order: 'write_date desc, id desc',
      ...searchContext,
    });
    if (!seedOverlap || overlapMs <= 0 || latest.length < pageSize) {
      return latest;
    }
    const latestDate = (latest[0] as any)?.write_date;
    const baselineMs = typeof latestDate === 'string' ? Date.parse(latestDate) : NaN;
    if (!Number.isFinite(baselineMs)) {
      return latest;
    }
    // Seed the full overlap window [W - overlapMs, W] into the baseline (+1 beyond maxCap so
    // pruneEdits records lastEvicted when >10,000 pre-existing rows fall in the window).
    const baselineOverlapDomain = buildOdooOverlapSweepDomain(baseDomain, baselineMs, overlapMs);
    const seeded = await searchOdooRecordsPaged<T>(client, model, baselineOverlapDomain, fields, {
      limit: Math.max(pageSize, maxPerPoll),
      fetchAll: true,
      maxRecords: Math.max(maxPerPoll, ODOO_FETCH_ALL_MAX_RECORDS) + 1,
      stopAtMax: true,
      order: 'write_date desc, id desc',
      ...searchContext,
    });
    const seenIds = new Set<unknown>(latest.map((item: any) => item.id));
    const combined = [...latest];
    for (const item of seeded) {
      if (!seenIds.has((item as any).id)) {
        seenIds.add((item as any).id);
        combined.push(item);
      }
    }
    return combined;
  }

  const cursorDomain = [...baseDomain, ...buildOdooUpdatedCursorDomain(sinceMs, lastId)];
  const forward = await searchOdooRecordsPaged<T>(client, model, cursorDomain, fields, {
    limit: pageSize,
    fetchAll: true,
    maxRecords: maxPerPoll,
    stopAtMax: true,
    order: 'write_date asc, id asc',
    ...searchContext,
  });

  // Only sweep the overlap window when not saturated by an ongoing burst, so bursts always advance forward
  if (overlapMs <= 0 || forward.length >= maxPerPoll) {
    return forward;
  }

  const overlapDomain = buildOdooOverlapSweepDomain(
    baseDomain,
    sinceMs,
    overlapMs,
    seenEditsInWindow,
    evictedCursor
  );
  const overlap = await searchOdooRecordsPaged<T>(client, model, overlapDomain, fields, {
    limit: Math.max(pageSize, maxPerPoll),
    fetchAll: true,
    maxRecords: Math.max(maxPerPoll, ODOO_FETCH_ALL_MAX_RECORDS),
    stopAtMax: true,
    order: 'write_date desc, id desc',
    ...searchContext,
  });

  if (overlap.length === 0) {
    return forward;
  }

  const seenIds = new Set<unknown>(forward.map((item: any) => item.id));
  const combined = [...forward];
  for (const item of overlap) {
    if (!seenIds.has((item as any).id)) {
      seenIds.add((item as any).id);
      combined.push(item);
    }
  }
  return combined;
};

/** Ensures a deterministic tie-breaker on `id` when paging across multiple requests */
const withDeterministicOrder = (order?: string): string => {
  if (!order || !order.trim()) {
    return 'id asc';
  }
  const hasId = order.split(',').some((part) => part.trim().split(/\s+/)[0] === 'id');
  return hasId ? order : `${order}, id asc`;
};

export type TOdooPagedSearchOptions = TOdooSearchReadOptions & {
  fetchAll?: boolean;
  /** Maximum records to fetch when `fetchAll` is true (defaults to ODOO_FETCH_ALL_MAX_RECORDS) */
  maxRecords?: number;
  /** When true, stop cleanly at `maxRecords` instead of throwing (used by bounded trigger polls) */
  stopAtMax?: boolean;
};

/**
 * Searches raw records of a model, optionally paging through matching records when `fetchAll` is true.
 *
 * When `fetchAll` is true, paging uses `limit` and `offset` with a deterministic `id` tie-breaker and enforces
 * `maxRecords` (default 10,000) so memory cannot grow without bound. Note that concurrent inserts/deletes
 * during offset-based paging can shift page boundaries.
 */
export const searchOdooRawPaged = async <T = any>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooPagedSearchOptions = {}
): Promise<T[]> => {
  const {
    fetchAll = false,
    limit = 50,
    offset = 0,
    order,
    context,
    maxRecords = ODOO_FETCH_ALL_MAX_RECORDS,
    stopAtMax = false,
  } = options;

  if (!Number.isInteger(limit) || limit <= 0) {
    throw new OdooError(
      `the "limit" option must be a positive integer; got ${JSON.stringify(limit)}`
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new OdooError(`the "offset" option cannot be negative; got ${JSON.stringify(offset)}`);
  }

  const fieldList = [...fields];
  if (!fetchAll) {
    return client.searchRead<T>(model, domain, fieldList, {
      limit,
      offset,
      ...(order ? { order } : {}),
      ...(context ? { context } : {}),
    });
  }

  const pagedOrder = withDeterministicOrder(order);
  const results: T[] = [];
  let currentOffset = offset;
  while (true) {
    const remaining = maxRecords - results.length;
    if (stopAtMax && remaining <= 0) {
      break;
    }
    const pageLimit = stopAtMax ? Math.min(limit, remaining) : Math.min(limit, remaining + 1);
    const batch = await client.searchRead<T>(model, domain, fieldList, {
      limit: pageLimit,
      offset: currentOffset,
      order: pagedOrder,
      ...(context ? { context } : {}),
    });
    if (!stopAtMax && results.length + batch.length > maxRecords) {
      throw new OdooError(
        `fetch_all exceeded the maximum of ${maxRecords} records; narrow your filter or page explicitly with "limit" and "offset"`
      );
    }
    results.push(...batch);
    if (batch.length < pageLimit) {
      break;
    }
    currentOffset += batch.length;
  }
  return results;
};

/**
 * Searches records with the fields of a list that the model has, normalized, optionally paging through all matching
 * records when `fetchAll` is true
 */
export const searchOdooRecordsPaged = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooPagedSearchOptions = {}
): Promise<T[]> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const availableFields = getOdooAvailableFields(definitions, fields);
  const records = await searchOdooRawPaged(client, model, domain, availableFields, options);
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/** Searches records with the fields of a list that the model has, and returns them normalized */
export const searchOdooRecords = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooSearchReadOptions = {}
): Promise<T[]> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const records = await client.searchRead(
    model,
    domain,
    getOdooAvailableFields(definitions, fields),
    options
  );
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/**
 * Reads one record by ID
 *
 * @param description how the record is named in the error, as "purchase order"
 *
 * @throws OdooError when there is no such record (or the user cannot see it)
 */
export const getOdooRecord = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  id: number,
  fields: readonly string[],
  description: string
): Promise<T> => {
  // search rather than read: reading a record that does not exist fails with a message about a missing record
  // that does not name it; an archived record (as a product that is no longer sold) is found as well
  const [record] = await searchOdooRecords<T>(client, model, [['id', '=', id]], fields, {
    limit: 1,
    context: { active_test: false },
  });
  if (!record) {
    throw new OdooError(
      `there is no ${description} with ID ${id} in Odoo, or the user cannot see it`
    );
  }
  return record;
};

/**
 * Returns the error that an action raises for a failure
 *
 * An option error keeps its code (CONNECTION-OPTION-ERROR) and message; any other error is reported with what the
 * action was doing.
 *
 * @param what what failed, as "confirm the purchase order"
 */
export const getOdooActionError = (what: string, error: unknown): Error => {
  if (error instanceof OdooOptionError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new OdooError(`Failed to ${what}: ${message}`);
};

/** Returns the ID of a reference to another record, as normalizeOdooRecord() returns it */
export const getOdooReferenceId = (value: unknown): number | undefined =>
  value && typeof value === 'object' && typeof (value as TOdooReference).id === 'number'
    ? (value as TOdooReference).id
    : undefined;

/**
 * Checks that the server has the fields of values to write to a model
 *
 * The fields differ between Odoo versions (as `email_cc` of a lead, which Odoo 20 removed); Odoo fails a write
 * with a field that it does not have with a message that does not name the option.
 *
 * @param options the option that sets each field, to name it in the error
 *
 * @throws OdooError naming the options whose fields the server does not have
 */
export const checkOdooWritableFields = async (
  client: IOdooClient,
  model: string,
  values: Record<string, unknown>,
  options: Record<string, string> = {}
): Promise<void> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const missing = Object.keys(values).filter((field) => !Object.hasOwn(definitions, field));
  if (missing.length) {
    const names = missing.map((field) => `"${options[field] ?? field}"`).join(', ');
    throw new OdooError(
      `this Odoo server has no ${missing.map((field) => `"${field}"`).join(', ')} field of ${model} (it ` +
        `depends on the version and the installed apps); leave the ${names} option${missing.length > 1 ? 's' : ''} ` +
        'empty'
    );
  }
};

/**
 * Resolves a partner title option (`'mr'`, `'Mr.'`, numeric ID, or `null`/`false`/`''` to clear) to the
 * `res.partner.title` record ID that Odoo expects for the `title` many2one field.
 *
 * @throws OdooError when a non-empty title string does not match any `res.partner.title` record
 */
export const resolveOdooPartnerTitleId = async (
  client: IOdooClient,
  title: unknown
): Promise<number | false> => {
  if (title === null || title === false || title === '') {
    return false;
  }
  if (typeof title === 'number' && Number.isInteger(title) && title > 0) {
    return title;
  }
  if (typeof title === 'string') {
    const trimmed = title.trim();
    if (!trimmed) {
      return false;
    }
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
    // Odoo stores titles with shortcut (e.g. "Mr.", "Dr.") and name (e.g. "Mister", "Doctor")
    const candidates = trimmed.endsWith('.')
      ? [trimmed, trimmed.slice(0, -1)]
      : [trimmed, `${trimmed}.`];
    const domain: unknown[] = [
      '|',
      '|',
      ['shortcut', 'ilike', candidates[0]],
      ['shortcut', 'ilike', candidates[1]],
      ['name', 'ilike', candidates[0]],
    ];
    const matches = await client.searchRead<{ id: number }>('res.partner.title', domain, ['id'], {
      limit: 1,
    });
    if (matches.length > 0 && typeof matches[0].id === 'number') {
      return matches[0].id;
    }
    throw new OdooError(
      `no Odoo partner title (res.partner.title) matched ${JSON.stringify(title)}`
    );
  }
  throw new OdooError(
    `the "contact_info.title" option must be a title name/shortcut, positive integer ID, or null/false to clear; got ${JSON.stringify(title)}`
  );
};

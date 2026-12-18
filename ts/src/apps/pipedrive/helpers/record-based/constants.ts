// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { PipedriveError } from '../../base-constants';
import { isPipedriveCustomField } from '../constants';
export const PipedriveTables = [
  'deals',
  'persons',
  'organizations',
  'activities',
  'products',
  'leads',
  'notes',
  'tasks',
] as const;

export const usePipedriveV1Endpoint = (tableName: string): boolean => {
  return ['leads', 'notes'].includes(tableName);
};

export type TPipedriveTable = (typeof PipedriveTables)[number];

export const PipedriveTableToFilterTypeMap: Record<TPipedriveTable, string> = {
  deals: 'deals',
  persons: 'people',
  organizations: 'org',
  products: 'products',
  activities: 'activity',
  leads: 'leads',
  notes: 'notes',
  tasks: 'tasks',
};

export const PipedriveTableToObjectMap: Record<TPipedriveTable, string> = {
  deals: 'deal',
  persons: 'person',
  organizations: 'organization',
  products: 'product',
  activities: 'activity',
  leads: 'lead',
  notes: 'note',
  tasks: 'task',
};

/** Reject unsupported table names before constructing an API path. */
export function pipedriveTablePath(table: unknown): string {
  if (typeof table !== 'string' || !(PipedriveTables as readonly string[]).includes(table)) {
    throw new PipedriveError('A supported Pipedrive table is required');
  }
  return usePipedriveV1Endpoint(table) ? `v1/${table}` : table;
}

export type TPipedriveRecordOperation = 'create' | 'update';

/**
 * Applies the v2 deal deletion contract: a deal cannot be created deleted (false, the state of every new deal, is
 * omitted because creation no longer accepts the field), and an update accepts only false, to restore a deleted deal.
 */
function pipedriveDealDeletion(body: Record<string, unknown>, operation: TPipedriveRecordOperation): void {
  if (!Object.hasOwn(body, 'is_deleted')) {
    return;
  }
  const value = body.is_deleted;
  // The field is not nullable; an absent value (as in column-format records) is not sent.
  if (value === undefined || value === null) {
    delete body.is_deleted;
    return;
  }
  if (typeof value !== 'boolean') {
    throw new PipedriveError('is_deleted must be a boolean');
  }
  if (value) {
    throw new PipedriveError(operation === 'create'
      ? 'A Pipedrive deal cannot be created as deleted (is_deleted must be false or omitted)'
      : 'is_deleted can only be set to false, to restore a deleted Pipedrive deal; delete the record to delete it');
  }
  if (operation === 'create') {
    delete body.is_deleted;
  }
}

/** The address field of each v2 table that has one. */
const PipedriveAddressFields: Partial<Record<string, string>> = {
  organizations: 'address',
  persons: 'postal_address',
};

/**
 * Since the 2026-12-18 revision the API documents that address components (country, postal_code, ...) are rejected
 * without the full address in value; an empty object (which clears an address on update) has no components.
 */
function pipedriveAddress(table: string, body: Record<string, unknown>): void {
  const field = PipedriveAddressFields[table];
  const address = field === undefined ? undefined : body[field];
  if (!address || typeof address !== 'object' || Array.isArray(address)) {
    return;
  }
  const { value, ...components } = address as Record<string, unknown>;
  if ((value === undefined || value === null) && Object.keys(components).length) {
    throw new PipedriveError(`${field} needs the full address in value when it has components (`
      + `${Object.keys(components).join(', ')}); send an empty object to clear it`);
  }
}

/** v2 nests custom values; v1 leads and notes retain their flat payloads. */
export function pipedriveRecordBody(table: string, record: Record<string, unknown>,
    operation: TPipedriveRecordOperation): Record<string, unknown> {
  pipedriveTablePath(table);
  const { custom_fields, ...body } = record;
  if (table === 'deals') {
    // A percentage; null (accepted by both creation and, since the 2026-12-09 revision, updates) clears it. Only a
    // pipeline with deal probability enabled takes either (2026-12-18 revision); the API checks that per pipeline.
    const probability = body.probability;
    if (probability !== undefined && probability !== null
        && !(Number.isInteger(probability) && (probability as number) >= 0 && (probability as number) <= 100)) {
      throw new PipedriveError('Deal probability must be an integer from 0 to 100 or null');
    }
    pipedriveDealDeletion(body, operation);
  }
  pipedriveAddress(table, body);
  const custom: Record<string, unknown> = {};
  if (custom_fields !== undefined) {
    if (!custom_fields || typeof custom_fields !== 'object' || Array.isArray(custom_fields)) {
      throw new PipedriveError('custom_fields must be an object');
    }
    Object.assign(custom, custom_fields);
  }
  for (const key of Object.keys(body)) {
    if (isPipedriveCustomField(key)) {
      custom[key] = body[key]; delete body[key];
    }
  }
  return usePipedriveV1Endpoint(table) ? { ...body, ...custom }
    : { ...body, ...(Object.keys(custom).length ? { custom_fields: custom } : {}) };
}

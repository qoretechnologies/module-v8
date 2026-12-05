// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreAppEventAction,
  TQoreOptions,
  TQoreType,
} from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import {
  pollCreatedItemsForTrigger,
  pollUpdatedItemsForTrigger,
} from '../../../global/helpers/event-triggers';
import { ODOO_APP_NAME, OdooError, OdooOptionError } from '../constants';
import { createOdooClient, getOdooConnection, TOdooConnection } from './constants';
import { getOdooPartnerAllowedValues } from './get-partner-allowed-values';
import { getOdooDateTime, searchOdooRecords, searchOdooRecordsPaged } from './records';
import { getOdooId } from './supply-chain';

const ODOO_TRIGGER_MAX_ITEMS_PER_POLL = 500;

/** Whether a trigger reports records as they are created, or every change of a record */
export type TOdooTriggerKind = 'new' | 'updated';

/**
 * Returns the most recently created or changed records of a model that match a domain, newest first
 *
 * References (as `picking_ids` of an order) that the trigger's event does not carry are removed.
 */
export const fetchLatestOdooRecords = async (options: {
  connection: TOdooConnection;
  model: string;
  fields: readonly string[];
  domain: unknown[];
  kind: TOdooTriggerKind;
  omit?: readonly string[];
  sinceMs?: number;
}): Promise<Record<string, any>[]> => {
  const { connection, model, fields, domain, kind, omit = [], sinceMs } = options;
  try {
    const client = await createOdooClient(connection);
    const records =
      kind === 'updated' && sinceMs !== undefined
        ? await searchOdooRecordsPaged(
            client,
            model,
            [...domain, ['write_date', '>=', getOdooDateTime(new Date(sinceMs), 'since')]],
            fields,
            {
              limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
              fetchAll: true,
              maxRecords: ODOO_TRIGGER_MAX_ITEMS_PER_POLL,
              stopAtMax: true,
              order: 'write_date asc, id asc',
            }
          )
        : await searchOdooRecords(client, model, domain, fields, {
            limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
            // a new record has a higher ID; a change sets the record's write_date
            order: kind === 'new' ? 'id desc' : 'write_date desc, id desc',
          });
    return records.map((record) => {
      const result = { ...record };
      for (const field of omit) {
        delete result[field];
      }
      return result;
    });
  } catch (error) {
    // an option error keeps its code (CONNECTION-OPTION-ERROR)
    if (error instanceof OdooOptionError) {
      throw error;
    }
    throw new OdooError(
      `Failed to fetch the latest records of ${model}: ${error instanceof Error ? error.message : error}`
    );
  }
};

/** The partner option of a trigger, which limits it to the records of one customer or vendor */
export const ODOO_TRIGGER_PARTNER_OPTION = {
  type: 'integer',
  required: false,
  get_allowed_values: getOdooPartnerAllowedValues,
} as const;

/**
 * Creates a trigger that polls a model for records that are created, or changed
 *
 * A record that is created is also reported by the trigger for changed records, as its first change. The trigger
 * for changed records reports each change once (by the record's write_date); several changes between two polls are
 * reported as one.
 */
export const createOdooRecordTrigger = <TOptions extends TQoreOptions>(definition: {
  action: string;
  kind: TOdooTriggerKind;
  model: string;
  fields: readonly string[];
  omit?: readonly string[];
  options: TOptions;
  /** Returns the conditions of the search for the trigger's options */
  getDomain: (opts: Record<string, any>) => unknown[];
  eventType: TQoreType;
}): TQoreAppEventAction<TOptions> => {
  const { action, kind, model, fields, omit, options, getDomain, eventType } = definition;
  const trigger_name = `odoo_${action}`;

  const getItems = (
    context: { conn_opts?: Record<string, any>; opts?: Record<string, any> },
    cursor?: { sinceMs?: number }
  ) =>
    fetchLatestOdooRecords({
      connection: getOdooConnection(context),
      model,
      fields,
      domain: getDomain(context.opts ?? {}),
      kind,
      omit,
      sinceMs: cursor?.sinceMs,
    });

  return QoreAppCreator.createLocalizedTrigger<TOptions>({
    app: ODOO_APP_NAME,
    action,
    action_code: EQoreAppActionCode.EVENT,
    options,
    event_function: async (context, update, should_stop) => {
      if (kind === 'new') {
        await pollCreatedItemsForTrigger({
          trigger_name,
          uniqueField: 'id',
          orderKey: (item) => item.id,
          getItems: () => getItems(context),
          update,
          should_stop,
        });
      } else {
        await pollUpdatedItemsForTrigger({
          trigger_name,
          uniqueField: 'id',
          updatedDateField: 'write_date',
          getItems: (cursor) => getItems(context, cursor),
          update,
          should_stop,
        });
      }
    },
    get_example_event_data: async (context) => {
      const [latest] = await getItems(context);
      return latest ?? null;
    },
    event_info: {
      desc: `Odoo ${model} ${kind === 'new' ? 'created' : 'changed'}`,
      type: eventType,
    },
  } as TQoreAppEventAction<TOptions>);
};

/** Returns the condition for the partner option of a trigger, if it is set */
export const getOdooTriggerPartnerDomain = (opts: Record<string, any>): unknown[][] =>
  opts.partner_id !== undefined && opts.partner_id !== null
    ? [['partner_id', '=', getOdooId(opts.partner_id, 'partner_id')]]
    : [];

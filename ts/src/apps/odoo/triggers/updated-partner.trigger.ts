// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import {
  IUpdatedItemsCursor,
  pollUpdatedItemsForTrigger,
} from '../../../global/helpers/event-triggers';
import { ODOO_APP_NAME, OdooError, OdooOptionError } from '../constants';
import { createOdooClient, getOdooConnection, TOdooConnection } from '../helpers/constants';
import { getOdooPartnerRoleDomain } from '../helpers/filters';
import {
  ODOO_FETCH_ALL_MAX_RECORDS,
  ODOO_TRIGGER_MAX_ITEMS_PER_POLL,
  ODOO_TRIGGER_OVERLAP_MS,
  searchOdooUpdatedRecordsForTrigger,
} from '../helpers/records';

export { ODOO_TRIGGER_MAX_ITEMS_PER_POLL, ODOO_TRIGGER_OVERLAP_MS };

const ODOO_PARTNER_TRIGGER_FIELDS = [
  'id',
  'name',
  'display_name',
  'email',
  'phone',
  'website',
  'street',
  'street2',
  'city',
  'zip',
  'country_id',
  'state_id',
  'company_id',
  'parent_id',
  'category_id',
  'is_company',
  'function',
  'lang',
  'tz',
  'vat',
  'ref',
  'industry_id',
  'comment',
  'active',
  'employee',
  'create_date',
  'write_date',
] as const;

const reference = {
  type: {
    type: 'hash',
    fields: {
      id: { type: 'integer' },
      name: { type: 'string' },
    },
  },
} as const;

const options = {
  include_archived: {
    type: 'bool',
    required: false,
    default_value: true,
  },
  role: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'customer', display_name: 'Customers' },
      { value: 'supplier', display_name: 'Vendors' },
    ],
  },
} satisfies TQoreOptions;

export const fetchLatestUpdatedPartners = async (
  connection: TOdooConnection,
  opts: {
    include_archived?: boolean;
    role?: string;
    sinceMs?: number;
    lastId?: string | number;
    seenEditsInWindow?: [string | number, number][];
    evictedCursor?: { sinceMs: number; lastId?: string | number };
    seedOverlap?: boolean;
    pageSize?: number;
    maxPerPoll?: number;
    overlapMs?: number;
  } = {}
) => {
  const includeArchived = opts.include_archived ?? true;
  const pageSize = opts.pageSize ?? DEFAULT_TRIGGER_POLL_ITEM_LIMIT;

  try {
    const client = await createOdooClient(connection);
    const domain: unknown[] = [];

    if (opts.role) {
      domain.push(...(await getOdooPartnerRoleDomain(client, opts.role)));
    }

    return await searchOdooUpdatedRecordsForTrigger(
      client,
      'res.partner',
      domain,
      ODOO_PARTNER_TRIGGER_FIELDS,
      {
        sinceMs: opts.sinceMs,
        lastId: opts.lastId,
        seenEditsInWindow: opts.seenEditsInWindow,
        evictedCursor: opts.evictedCursor,
        seedOverlap: opts.seedOverlap,
        pageSize,
        maxPerPoll: opts.maxPerPoll,
        overlapMs: opts.overlapMs,
        ...(includeArchived ? { context: { active_test: false } } : {}),
      }
    );
  } catch (error) {
    if (error instanceof OdooOptionError) {
      throw error;
    }
    throw new OdooError(
      `Failed to fetch latest updated partners: ${error instanceof Error ? error.message : error}`
    );
  }
};

const OdooUpdatedPartnerTrigger = QoreAppCreator.createLocalizedTrigger<typeof options>({
  app: ODOO_APP_NAME,
  action: 'updated_partner',
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const connection = getOdooConnection(context);
    const { include_archived, role } = context?.opts || {};

    const getItems = (cursor?: IUpdatedItemsCursor) =>
      fetchLatestUpdatedPartners(connection, {
        include_archived,
        role,
        sinceMs: cursor?.sinceMs,
        lastId: cursor?.lastId,
        seenEditsInWindow: cursor?.seenEditsInWindow,
        evictedCursor: cursor?.evictedCursor,
        seedOverlap: cursor === undefined,
      });

    // Each change of a partner by write_date; because Odoo's write_date has 1-second resolution,
    // a second edit to the same partner within the same second is not delivered as a separate event.
    await pollUpdatedItemsForTrigger({
      trigger_name: 'odoo_updated_partner',
      // all changes since the last poll are read
      listLimit: Infinity,
      uniqueField: 'id',
      updatedDateField: 'write_date',
      retainWindowMs: ODOO_TRIGGER_OVERLAP_MS,
      maxRetainedItems: ODOO_FETCH_ALL_MAX_RECORDS,
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const connection = getOdooConnection(context);
    const { include_archived, role } = context?.opts || {};

    const partners = await fetchLatestUpdatedPartners(connection, {
      include_archived,
      role,
    });

    return partners.length > 0 ? partners[0] : null;
  },
  event_info: {
    desc: 'Odoo Updated Partner Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        id: { type: 'integer' },
        name: { type: 'string' },
        display_name: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        website: { type: 'string' },
        street: { type: 'string' },
        street2: { type: 'string' },
        city: { type: 'string' },
        zip: { type: 'string' },
        country_id: reference,
        state_id: reference,
        company_id: reference,
        parent_id: reference,
        category_id: {
          type: {
            type: 'list',
            element_type: 'integer',
          },
        },
        is_company: { type: 'bool' },
        function: { type: 'string' },
        lang: { type: 'string' },
        tz: { type: 'string' },
        vat: { type: 'string' },
        ref: { type: 'string' },
        industry_id: reference,
        comment: { type: 'string' },
        active: { type: 'bool' },
        employee: { type: 'bool' },
        create_date: { type: 'string' },
        write_date: { type: 'string' },
      },
    },
  },
});

export default OdooUpdatedPartnerTrigger;

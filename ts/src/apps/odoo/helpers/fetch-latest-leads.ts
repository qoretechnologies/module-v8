import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import { OdooError } from '../constants';
import { createOdooClient, TOdooConnection } from './constants';
import {
  buildOdooOverlapSweepDomain,
  buildOdooUpdatedCursorDomain,
  getOdooAvailableFields,
  getOdooFieldDefinitions,
  getOdooIsoDateTime,
  ODOO_FETCH_ALL_MAX_RECORDS,
  ODOO_TRIGGER_MAX_ITEMS_PER_POLL,
  ODOO_TRIGGER_OVERLAP_MS,
  searchOdooRawPaged,
} from './records';

const LeadFields = [
  'id',
  'name',
  'contact_name',
  'partner_name',
  'email_from',
  'phone',
  'function',
  'website',
  'street',
  'street2',
  'city',
  'zip',
  'country_id',
  'state_id',
  'user_id',
  'team_id',
  'stage_id',
  'company_id',
  'partner_id',
  'campaign_id',
  'medium_id',
  'source_id',
  'type',
  'priority',
  'probability',
  'date_deadline',
  'description',
  'active',
  'color',
  'referred',
  'email_cc',
  'activity_summary',
  'activity_type_id',
  'tag_ids',
  'create_date',
  'write_date',
  'message_bounce',
  'lost_reason_id',
  'lang_code',
];

export const fetchLatestOdooLeadsForTriggers = async (
  options: TOdooConnection & {
    company_id?: number;
    team_id?: number;
    user_id?: number;
    stage_id?: number;
    lead_type?: string;
    tag_ids?: number[];
    type: 'new_lead' | 'updated_lead';
    sinceMs?: number;
    lastId?: string | number;
    seenEditsInWindow?: [string | number, number][];
    evictedCursor?: { sinceMs: number; lastId?: string | number };
    seedOverlap?: boolean;
    pageSize?: number;
    maxPerPoll?: number;
    overlapMs?: number;
  }
) => {
  const {
    company_id,
    team_id,
    user_id,
    stage_id,
    lead_type,
    type,
    tag_ids,
    sinceMs,
    lastId,
    seenEditsInWindow,
    evictedCursor,
    seedOverlap = false,
    pageSize = DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    maxPerPoll = ODOO_TRIGGER_MAX_ITEMS_PER_POLL,
    overlapMs = ODOO_TRIGGER_OVERLAP_MS,
    ...connection
  } = options;

  try {
    const client = await createOdooClient(connection);

    const baseDomain: unknown[] = [
      ['active', '=', true],
      ...(company_id ? [['company_id', '=', company_id]] : []),
      ...(team_id ? [['team_id', '=', team_id]] : []),
      ...(user_id ? [['user_id', '=', user_id]] : []),
      ...(stage_id ? [['stage_id', '=', stage_id]] : []),
      ...(lead_type && lead_type !== 'both' ? [['type', '=', lead_type]] : []),
      ...(tag_ids && tag_ids.length > 0 ? [['tag_ids', 'in', tag_ids]] : []),
    ];

    // only the fields that the server has: Odoo 20 removed "email_cc"
    const fields = getOdooAvailableFields(
      await getOdooFieldDefinitions(client, 'crm.lead'),
      LeadFields
    );

    let leads: any[];
    if (type === 'updated_lead' && sinceMs !== undefined) {
      const cursorDomain = [...baseDomain, ...buildOdooUpdatedCursorDomain(sinceMs, lastId)];
      const forward = await searchOdooRawPaged(client, 'crm.lead', cursorDomain, fields, {
        limit: pageSize,
        fetchAll: true,
        maxRecords: maxPerPoll,
        stopAtMax: true,
        order: 'write_date asc, id asc',
      });
      if (overlapMs > 0 && forward.length < maxPerPoll) {
        const overlapDomain = buildOdooOverlapSweepDomain(
          baseDomain,
          sinceMs,
          overlapMs,
          seenEditsInWindow,
          evictedCursor
        );
        const overlap = await searchOdooRawPaged(client, 'crm.lead', overlapDomain, fields, {
          limit: Math.max(pageSize, maxPerPoll),
          fetchAll: true,
          maxRecords: Math.max(maxPerPoll, ODOO_FETCH_ALL_MAX_RECORDS),
          stopAtMax: true,
          order: 'write_date desc, id desc',
        });
        const seenIds = new Set(forward.map((lead: any) => lead.id));
        leads = [...forward, ...overlap.filter((lead: any) => !seenIds.has(lead.id))];
      } else {
        leads = forward;
      }
    } else {
      leads = await client.searchRead('crm.lead', baseDomain, fields, {
        limit: pageSize,
        order: type === 'new_lead' ? 'create_date desc, id desc' : 'write_date desc, id desc',
      });
      if (type === 'updated_lead' && seedOverlap && overlapMs > 0 && leads.length >= pageSize) {
        const latestDate = leads[0]?.write_date;
        const baselineMs =
          typeof latestDate === 'string' ? Date.parse(getOdooIsoDateTime(latestDate)) : NaN;
        if (Number.isFinite(baselineMs)) {
          const baselineOverlapDomain = buildOdooOverlapSweepDomain(
            baseDomain,
            baselineMs,
            overlapMs
          );
          const seeded = await searchOdooRawPaged(
            client,
            'crm.lead',
            baselineOverlapDomain,
            fields,
            {
              limit: Math.max(pageSize, maxPerPoll),
              fetchAll: true,
              maxRecords: Math.max(maxPerPoll, ODOO_FETCH_ALL_MAX_RECORDS) + 1,
              stopAtMax: true,
              order: 'write_date desc, id desc',
            }
          );
          const seenIds = new Set(leads.map((lead: any) => lead.id));
          leads = [...leads, ...seeded.filter((lead: any) => !seenIds.has(lead.id))];
        }
      }
    }

    if (leads.length === 0) {
      return [];
    }

    return leads.map((lead: any) => {
      const transformedLead = { ...lead };

      // Odoo's dates and times are UTC without a time zone ("2026-12-04 17:41:22"); ISO 8601 says so, which
      // the trigger for changed leads relies on to compare them
      for (const field of ['create_date', 'write_date']) {
        if (typeof transformedLead[field] === 'string') {
          transformedLead[field] = getOdooIsoDateTime(transformedLead[field]);
        }
      }

      const many2oneFields = [
        'country_id',
        'state_id',
        'user_id',
        'team_id',
        'stage_id',
        'company_id',
        'partner_id',
        'campaign_id',
        'medium_id',
        'source_id',
        'activity_type_id',
        'lost_reason_id',
      ];

      many2oneFields.forEach((field) => {
        if (transformedLead[field] && typeof transformedLead[field] === 'number') {
          transformedLead[field] = {
            id: transformedLead[field],
            name: '',
          };
        } else if (transformedLead[field] && Array.isArray(transformedLead[field])) {
          transformedLead[field] = {
            id: transformedLead[field]?.[0],
            name: transformedLead[field]?.[1] || '',
          };
        }
      });

      return transformedLead;
    });
  } catch (error) {
    throw new OdooError(`Failed to fetch latest leads: ${error.message || error}`);
  }
};

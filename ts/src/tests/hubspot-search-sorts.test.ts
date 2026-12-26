// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { HUBSPOT_COMPANIES_ACTIONS } from '../apps/hubspot/allowed-paths/companies';
import { HUBSPOT_CONTACTS_ACTIONS } from '../apps/hubspot/allowed-paths/contacts';
import { HUBSPOT_CUSTOM_OBJECTS_ACTIONS } from '../apps/hubspot/allowed-paths/custom-objects';
import { HUBSPOT_DEALS_ACTIONS } from '../apps/hubspot/allowed-paths/deals';
import { HUBSPOT_LEADS_ACTIONS } from '../apps/hubspot/allowed-paths/leads';
import { HUBSPOT_PRODUCTS_ACTIONS } from '../apps/hubspot/allowed-paths/products';
import { HUBSPOT_TICKETS_ACTIONS } from '../apps/hubspot/allowed-paths/tickets';
import { HUBSPOT_USERS_ACTIONS } from '../apps/hubspot/allowed-paths/users';

describe('HubSpot search sort orders', () => {
  const searches = [
    ...HUBSPOT_COMPANIES_ACTIONS,
    ...HUBSPOT_CONTACTS_ACTIONS,
    ...HUBSPOT_CUSTOM_OBJECTS_ACTIONS,
    ...HUBSPOT_DEALS_ACTIONS,
    ...HUBSPOT_LEADS_ACTIONS,
    ...HUBSPOT_PRODUCTS_ACTIONS,
    ...HUBSPOT_TICKETS_ACTIONS,
    ...HUBSPOT_USERS_ACTIONS,
  ].filter((action) => action.swagger_path.endsWith('/search/POST')) as any[];
  const cases = searches.map((action) => [action.swagger_path, action] as const);
  const convert = (action: any, body: Record<string, unknown>) =>
    action.request_data_converter({ query: { a: 1 }, body }, {});

  it('covers the searches of all eight objects', () => {
    expect(searches.map((action) => action.swagger_path).sort()).toEqual([
      '/crm/v3/objects/0-3/search/POST',
      '/crm/v3/objects/companies/search/POST',
      '/crm/v3/objects/contacts/search/POST',
      '/crm/v3/objects/leads/search/POST',
      '/crm/v3/objects/products/search/POST',
      '/crm/v3/objects/tickets/search/POST',
      '/crm/v3/objects/users/search/POST',
      '/crm/v3/objects/{objectType}/search/POST',
    ]);
  });

  it.each(cases)('%s gives the order as a property name and keeps the rest', (_path, action) => {
    for (const [sorts, sent] of [
      [[{ propertyName: 'email', direction: 'ASCENDING' }], ['email']],
      [[{ propertyName: 'createdate', direction: 'DESCENDING' }], ['-createdate']],
      [[{ propertyName: 'email' }], ['email']],
      [[{ propertyName: 'email', direction: null }], ['email']],
      [[], []],
      [null, []],
      [undefined, []],
    ]) {
      const body = { limit: 10, sorts };
      expect(convert(action, body)).toEqual({ query: { a: 1 }, body: { limit: 10, sorts: sent } });
      expect(body).toEqual({ limit: 10, sorts });
    }
  });

  it.each(cases)('%s refuses a wrong order with the name of the option', (_path, action) => {
    const name = { propertyName: 'email' };
    for (const [sorts, text] of [
      [[name, { propertyName: 'createdate' }], /"sorts" has 2 sort orders.*only one/],
      [[{ ...name, direction: 'UP' }], /"sorts".*"direction"/],
      [[{ propertyName: '' }], /"sorts".*"propertyName"/],
      [[{ propertyName: ' ' }], /"sorts".*"propertyName"/],
      [[{ propertyName: '-email' }], /"sorts".*"propertyName"/],
      [[{ direction: 'ASCENDING' }], /"sorts".*"propertyName"/],
      [[null], /"sorts".*"propertyName"/],
    ] as const) {
      expect(() => convert(action, { sorts })).toThrow(text);
    }
  });
});

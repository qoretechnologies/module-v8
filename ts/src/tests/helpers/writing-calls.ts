// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** More records than one request can change */
const MANY = Array.from({ length: 101 }, (_, id) => ({ id: id + 1, name: 'n' }));

const ENTRY = {
  sys: { id: 'e', type: 'Entry', version: 1, publishedVersion: 1 },
  name: 'n',
  fields: { file: { 'en-US': { url: '//example.com/a' } } },
};
const location = (id: string, resourceName: string, last: string) => ({
  id,
  area: 'wit',
  resourceName,
  routeTemplate: `{project}/_apis/{area}/${resourceName}/${last}`,
  resourceVersion: 3,
  minVersion: '1.0',
  maxVersion: '7.2',
  releasedVersion: '7.1',
});

/** The answers that lead an action or a table to its writing request: the first one whose path fits */
const ANSWERS: Record<string, Array<[RegExp, unknown]>> = {
  'active-campaign': [
    [
      /./,
      {
        contact: { id: '7' },
        contacts: [
          { id: '1', email: 'n' },
          { id: '2', email: 'n' },
        ],
      },
    ],
  ],
  'active-directory': [[/./, { id: '1', accountEnabled: true }]],
  airtable: [
    [/meta\/bases\/.*tables/, { tables: [{ id: 't', name: 't', fields: [] }] }],
    [/meta\/bases/, { bases: [{ id: 'b', name: 'b' }] }],
    [/./, { records: [{ id: 'r', fields: {} }] }],
  ],
  'amazon-cloudfront': [
    [
      /\/distribution\/.*config/,
      '<?xml version="1.0"?><DistributionConfig><CallerReference>r</CallerReference><Comment></Comment><Enabled>true</Enabled></DistributionConfig>',
    ],
  ],
  asana: [
    [/tasks\/search/, { data: [{ gid: '1' }, { gid: '2' }] }],
    [/\/projects/, { data: [{ gid: 'p', name: 'p' }] }],
    [/\/workspaces/, { data: [{ gid: 'w', name: 'w' }] }],
    [/./, { data: { gid: '1' } }],
  ],
  attio: [
    [/records\/query/, { data: ['1', '2'].map((id) => ({ id: { record_id: id } })) }],
    [/./, { data: { id: { record_id: 'r' }, parent_object: ['people'], values: {} } }],
  ],
  'azure-devops': [[/ResourceAreas/i, { count: 0, value: [] }]],
  bamboohr: [
    [/meta\/fields/, [{ id: '1', name: 'First name', alias: 'firstName', type: 'text' }]],
    [
      /directory|reports\/custom/,
      { employees: ['1', '2'].map((id) => ({ id, firstName: 'n' })), fields: [] },
    ],
  ],
  baserow: [
    [/all-tables/, [{ id: 7, name: 't' }]],
    [/./, { items: [{ id: 1 }], results: [{ id: 1 }, { id: 2 }], count: 2 }],
  ],
  calendly: [
    [
      /users\/me/,
      {
        resource: {
          uri: 'https://api.calendly.com/users/1',
          current_organization: 'https://api.calendly.com/organizations/1',
        },
      },
    ],
  ],
  clickup: [
    [/\/task\?/, { tasks: [{ id: '1' }, { id: '2' }], last_page: true }],
    [/\/field/, { fields: [] }],
    [/space\/.*list/, { lists: [{ id: 'l', name: 'l' }] }],
    [/space\/.*folder/, { folders: [] }],
    [/team\/.*space/, { spaces: [{ id: 's', name: 's' }] }],
    [/\/team/, { teams: [{ id: 'w', name: 'w' }] }],
    [/./, { id: '1' }],
  ],
  contentful: [
    [/\/locales/, { items: [{ code: 'en-US', default: true }] }],
    [/\/content_types\//, { ...ENTRY, fields: [{ id: '7', name: 'a', type: 'Symbol' }] }],
    [/\/(entries|assets)/, ENTRY],
  ],
  'facebook-pages': [[/./, { access_token: 'invented-login', data: [] }]],
  freshdesk: [
    [
      /search/,
      {
        total: 2,
        results: [
          { id: 1, email: 'n' },
          { id: 2, email: 'n' },
        ],
      },
    ],
    [/./, { id: 1 }],
  ],
  'google-docs': [
    [
      /\/documents\//,
      { title: 't', body: { content: [{ endIndex: 5, paragraph: { elements: [] } }] } },
    ],
    [
      /permissions/,
      {
        permissions: ['a', 'b'].map((name) => ({
          type: 'user',
          role: 'reader',
          emailAddress: `${name}@example.com`,
        })),
      },
    ],
    [/./, { id: 'd', documentId: 'd' }],
  ],
  'google-sheets': [
    [/\/drive\//, { files: [{ id: 's', name: 't' }] }],
    [
      /./,
      {
        spreadsheetId: 's',
        replies: [{ addSheet: { properties: { sheetId: 7 } } }],
        sheets: [
          {
            properties: {
              sheetId: 7,
              title: 'a',
              gridProperties: { rowCount: 10, columnCount: 3 },
            },
          },
        ],
        values: [['name'], ['n'], ['m']],
      },
    ],
  ],
  helpscout: [[/conversations\/[^/]+$/, { tags: [] }]],
  hubspot: [
    [/integrations\/v1\/me/, { portalId: 7 }],
    [/schemas/, { results: [{ name: 'contacts', objectTypeId: '0-1' }] }],
    [/search/, { results: [{ id: '1' }, { id: '2' }] }],
    [
      // a result for each record, without which the app ends with an error
      /batch\/(create|upsert)/,
      {
        results: [
          { id: '1', properties: { name: 'n' } },
          { id: '2', properties: { name: 'm' } },
        ],
      },
    ],
    [/./, { results: [{ id: '1', properties: {} }] }],
  ],
  jira: [
    [/\/field/, []],
    [
      /search/,
      { issues: ['A-1', 'A-2'].map((key) => ({ key, fields: { summary: 'n' } })), isLast: true },
    ],
    [/./, { issues: [{ key: 'A-1' }], errors: [] }],
  ],
  mailchimp: [
    [/merge-fields/, { merge_fields: [], total_items: 0 }],
    [
      /members(\?|$)/,
      { members: ['1', '2'].map((id) => ({ id, email_address: 'n' })), total_items: 2 },
    ],
    [/lists(\?|$)/, { lists: [{ id: 'l', name: 't' }], total_items: 1 }],
  ],
  netsuite: [[/suiteql/, { items: [{ id: '1' }, { id: '2' }], hasMore: false }]],
  nocodb: [
    [/bases\/.*tables/, { list: [{ id: 't', title: 't', table_name: 't' }] }],
    [/workspaces\/.*bases/, { list: [{ id: 'b', title: 'b' }] }],
    [/workspaces/, { list: [{ id: 'w', title: 'w' }] }],
    [
      /./,
      {
        records: [
          { id: 1, fields: {} },
          { id: 2, fields: {} },
        ],
      },
    ],
  ],
  notion: [
    [
      /./,
      {
        id: '1',
        results: ['1', '2', '3', '4'].map((id) => ({
          id,
          // one data source has the title of the table
          title: id === '1' ? [{ plain_text: 't' }] : [],
          properties: { name: { type: 'title', title: [] } },
        })),
        data_sources: [{ id: 'd' }],
        properties: { name: { type: 'title', title: [] } },
      },
    ],
  ],
  pipedrive: [[/./, { success: true, data: [{ id: 1 }, { id: 2 }], id: 1 }]],
  quickbooks: [
    [
      /query/,
      {
        QueryResponse: {
          Customer: [
            { Id: '1', SyncToken: '0' },
            { Id: '2', SyncToken: '0' },
          ],
        },
      },
    ],
    [
      /./,
      Object.fromEntries(
        ['Bill', 'Customer', 'Estimate', 'Invoice', 'Payment', 'Vendor'].map((name) => [
          name,
          { Id: '7', SyncToken: '0', CustomerRef: { value: '1' }, Line: [] },
        ])
      ),
    ],
  ],
  seatable: [
    [/app-access-token/, { access_token: 'a', dtable_uuid: 'u', dtable_server: 'https://s' }],
  ],
  shopify: [[/./, { data: {} }]],
  slack: [[/./, { ok: true, upload_url: 'https://files.example.com/u', file_id: 'F1' }]],
  trello: [
    [/customFields/, []],
    [/boards\/.*lists/, [{ id: 'l', name: 'l' }]],
    [/members\/me\/boards/, [{ id: 'b', name: 'b' }]],
    [/cards(\?|$)/, ['1', '2'].map((id) => ({ id, idList: 'l', name: 'n' }))],
    [/./, { id: '1' }],
  ],
  youtube: [
    [/\/videos/, { items: [{ id: 'v', snippet: { title: 't', categoryId: '1' }, status: {} }] }],
  ],
  zendesk: [
    [/custom_objects/, { custom_object_records: MANY.slice(0, 2), meta: { has_more: false } }],
    [/search|users/, { results: MANY, users: [{ id: 1 }], count: MANY.length, next_page: null }],
    [/job_status/, { job_status: { id: 'j', status: 'completed', results: [{ success: true }] } }],
    [/_many/, { job_status: { id: 'j', status: 'completed', results: [{ success: true }] } }],
  ],
};

const AZURE_LOCATIONS = {
  count: 3,
  value: [
    {
      ...location('e81700f7-3be2-46de-8624-2eb35882fcaa', 'ResourceAreas', ''),
      area: 'Location',
      routeTemplate: '_apis/{resource}/{areaId}',
    },
    location('62d3d110-0047-428c-ad3c-4fe872c91c74', 'workItems', '${type}'),
    location('72c7ddf8-2cdc-4f60-90cd-ab71c14a399b', 'workItems', '{id}'),
  ],
};

export const answerOf =
  (app: string) =>
  (method: string, url: string): unknown =>
    method === 'OPTIONS'
      ? AZURE_LOCATIONS
      : (ANSWERS[app]?.find(([path]) => path.test(url))?.[1] ?? {});

const CHANNEL = { channel: 'C1', timestamp: '1700000000.000100' };
const MEETING = {
  subject: 's',
  startDateTime: '2026-12-26T10:00:00Z',
  endDateTime: '2026-12-26T11:00:00Z',
};
const PNG = {
  name: 'a.png',
  mime_type: 'image/png',
  content:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
};
const FILE = { name: 'a.txt', mime_type: 'text/plain', content: 'YQ==' };

/** Values that an action needs and that its declaration does not tell */
export const VALUES: Record<string, Record<string, any>> = {
  'facebook-pages/create_page_post': { page_id: 'p', message: 'm' },
  'google-chat/delete_message': { spaceId: 'spaces/AAAA', messageId: 'spaces/AAAA/messages/BBBB' },
  'google-chat/send_message': { spaceId: 'spaces/AAAA' },
  'google-contacts/add_contact_to_group': {
    group_resource_name: 'contactGroups/g',
    contact_resource_name: 'people/p',
  },
  'quickbooks/create_bill': {
    vendor_id: '1',
    line_item_type: 'AccountBasedExpenseLineDetail',
    line_items: [{ account_id: '1', amount: 1, description: 'd' }],
  },
  'shopify/add-line-item-to-order': {
    orderId: 'o',
    type: 'product',
    quantity: 1,
    variantId: 'v',
    notifyCustomer: false,
  },
  'outlook/create-event': {
    calendarId: 'c',
    title: 't',
    start: '2026-03-04T15:00:00Z',
    end: '2026-03-04T16:00:00Z',
    timezone: 'Europe/Berlin',
  },
  'notion/create_database_item': { data_source_id: 'd', properties: { name: 'n' } },
  'notion/update_database_item': {
    data_source_id: 'd',
    page_id: 'p',
    item_id: 'p',
    properties: { name: 'n' },
  },
  'telegram/send_photo': { chat: '1', photo: PNG, file: PNG },
  'active-directory/create_user': {
    displayName: 'n',
    mailNickname: 'n',
    userPrincipalName: 'a@example.com',
    password: 'invented-login',
  },
  'amazon-sns/create_topic': { name: 't', topic_name: 't' },
  'amazon-sqs/create_queue': { queue_name: 'q' },
  'attio/create_object_record': { object: 'people', attributes: { name: 'n' } },
  'attio/update_object_record': { object: 'people', record_id: 'r', attributes: { name: 'n' } },
  'bamboohr/create_employee': {
    employee_data: { firstName: 'a', lastName: 'b' },
    firstName: 'a',
    lastName: 'b',
  },
  'brevo/remove_contacts_from_list': { listId: 7, emails: ['a@example.com', 'b@example.com'] },
  'browse-ai/run_task': { robot: 'r', inputParameters: {} },
  'browse-ai/run_bulk_task': { robot: 'r', title: 't', inputParameters: [{ a: 'b' }] },
  'google-sheets/add_spreadsheet_rows': {
    spreadsheet_id: 's',
    sheet_id: '7',
    rows: [{ name: 'x' }],
    insert_at_start: true,
  },
  'google-sheets/create_spreadsheet': { title: 't', headers: ['a'] },
  'sendgrid/delete_blocks': { emails: ['a@example.com', 'b@example.com'] },
  'sendgrid/delete_bounces': { emails: ['a@example.com', 'b@example.com'] },
  'sendgrid/remove_contacts_from_list': { listId: 'l', contactIds: ['a', 'b'] },
  'google-sheets/clear_spreadsheet_rows': { spreadsheet_id: 's', sheet_id: '7' },
  'google-sheets/update_spreadsheet_rows': {
    spreadsheet_id: 's',
    sheet_id: '7',
    rows: [{ row_index: 2, name: 'x' }],
  },
  'monday/create_record': { board_id: '7', item_name: 'n', column_values: { a: 'b' } },
  'monday/update_record': { board_id: '7', item_id: '7', column_values: { a: 'b' } },
  'openrouter/chat_completion': { model: 'm', messages: [{ role: 'user', content: 'c' }] },
  'openrouter/send_prompt': { model: 'm', prompt: 'p' },
  'slack/add_reaction': { ...CHANNEL, reaction: 'x', name: 'x', emoji: 'x' },
  'slack/delete_message': { ...CHANNEL, ts: CHANNEL.timestamp },
  'slack/pin_message': { ...CHANNEL, ts: CHANNEL.timestamp },
  'slack/unpin_message': { ...CHANNEL, ts: CHANNEL.timestamp },
  'slack/update_message': { ...CHANNEL, ts: CHANNEL.timestamp, text: 't', message: 't' },
  'slack/upload_file': { channel: 'C1', file: FILE },
  'teams/create-meeting': MEETING,
  'teams/update-meeting': { meetingId: 'm', ...MEETING },
  'telegram/send_poll': { chat: '1', question: 'q', answers: ['a', 'b'] },
  'webflow/mark_order_status': { site: 's', order: 'o', status: 'refunded' },
};

/** The options of a table, or of several with code of their own, for the apps that do not take every name */
export const TABLES: Record<string, Record<string, any> | Array<Record<string, any>>> = {
  'active-campaign': { table: 'Contacts' },
  airtable: { table: 'b/t' },
  asana: { table: 'w|p' },
  attio: { table: 't', matching_attribute: 'name' },
  bamboohr: { table: 'Employees' },
  clickup: { table: 'w|s|l' },
  freshdesk: { table: 'Contacts' },
  hubspot: { table: 'contacts', idProperty: 'name' },
  nocodb: { table: 'w|b|t' },
  pipedrive: { table: 'persons' },
  quickbooks: { table: 'Customer' },
  shopify: { table: 'Products' },
  trello: { table: 'b|l' },
  zendesk: [{ table: 'tickets' }, { table: 't' }],
};

/** The records that are created in a table, by column: two of them, as an app can send a request for each */
export const RECORDS: Record<string, Record<string, any[]>> = {
  bamboohr: { firstName: ['a', 'b'], lastName: ['c', 'd'] },
  freshdesk: { name: ['a', 'b'], email: ['a@example.com', 'b@example.com'] },
  mailchimp: { email_address: ['a@example.com', 'b@example.com'] },
  shopify: { title: ['a', 'b'] },
};

/** The field of the condition of an update or a deletion, where it is not "name" */
export const FIELDS: Record<string, string> = {
  bamboohr: 'first_name',
  'active-campaign': 'email',
  freshdesk: 'email',
  jira: 'summary',
  mailchimp: 'email_address',
  quickbooks: 'DisplayName',
  shopify: 'title',
};

export const WHERE: Record<string, any> = {
  'google-sheets': { exp: 'row-ids', args: [{ type_code: 'value', value: [2, 3] }] },
};

/** The library of the app repeats these: the service recognizes a repeated request by its ID */
export const MAY_REPEAT = ['amazon-cloudfront/invalidate_item'];

/**
 * These send their writing requests at the same time, or go on with the other records and name those that failed: when
 * one request fails, others can follow, but none is sent again
 */
export const OTHERS_FOLLOW = [
  'mailchimp/(delete records)',
  'mailchimp/(update records)',
  'zendesk/(create records)',
  'zendesk/new_ticket (deregister)',
];

/**
 * These go on with the other records after a request that failed, and leave the record out of their result without an
 * error; none of their requests is sent again
 */
export const LEFT_OUT = [
  'asana/(delete records)',
  'asana/(update records)',
  'bamboohr/(update records)',
  'freshdesk/(delete records)',
  'freshdesk/(update records)',
  'google-docs/create_document_from_template',
  'google-docs/create_document_from_text',
  'hubspot/(delete records)',
  'hubspot/(update records)',
  'jira/(delete records)',
  'jira/(update records)',
  'netsuite/(delete records)',
  'netsuite/(update records)',
  'notion/(create records)',
  'notion/(delete records)',
  'notion/(update records)',
  'pipedrive/(create records)',
  'pipedrive/(delete records)',
  'pipedrive/(update records)',
  'sendgrid/remove_contacts_from_list',
  'zendesk/(delete records)',
  'zendesk/(update records)',
];

/**
 * The library loses these statuses of a refusal if the answer is not JSON, and gives the same error for the status 500:
 * the action says that the answer can't be read and that the request may have been carried out
 */
export const STATUS_LOST: Record<string, number[]> = { webflow: [401, 404, 429] };

/** These send no writing request here */
export const NOT_REACHED: string[] = [
  // the records of the table that is used here cannot be deleted
  'quickbooks/(delete records)',
];

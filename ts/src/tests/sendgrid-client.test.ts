// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { Client } from '@sendgrid/client';
import { createSendGridClient } from '../apps/sendgrid/helpers/constants';
import addContact from '../apps/sendgrid/actions/add-or-update-contact.action';
import removeContacts from '../apps/sendgrid/actions/remove-contacts-from-list.action';

const run = (action: unknown, input: Record<string, unknown>, token: string) =>
  (action as any).api_function(input, undefined, { conn_opts: { token } });

describe('SendGrid client', () => {
  let sent: [string, string][];

  beforeEach(() => {
    sent = [];
    jest.spyOn(Client.prototype, 'request').mockImplementation(async function (this: any, data: any) {
      sent.push([this.createRequest(data).headers.Authorization, data.url]);
      // the answer comes later, so that another call can begin
      await new Promise((resolve) => setImmediate(resolve));
      return [{ body: { persisted_recipients: ['r'] } }, {}] as any;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('belongs to one call', () => {
    const client = createSendGridClient('SG.a');
    expect(createSendGridClient('SG.b')).not.toBe(client);
  });

  it.each([
    ['remove contacts from a list', removeContacts, { listId: 'l', contactIds: ['1', '2', '3'] }, 3],
    ['add a contact to lists', addContact, { email: 'a@example.com', listIds: ['1', '2'] }, 3],
  ])('stays the same for all requests of one call: %s', async (_name, action, input, count) => {
    const first = run(action, input, 'SG.a');
    const second = run(action, input, 'SG.b');
    await Promise.all([first, second]);
    for (const token of ['SG.a', 'SG.b']) {
      expect(sent.filter(([login]) => login === `Bearer ${token}`)).toHaveLength(count);
    }
  });
});

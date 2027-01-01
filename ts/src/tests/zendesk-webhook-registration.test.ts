// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The webhook and the trigger that the Zendesk new_ticket trigger registers: both or none.
// No request leaves the process.

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import newTicket from '../apps/zendesk/triggers/new-ticket.trigger';

const url = 'https://host.example/hook/invented';
const post = jest.spyOn(QorusRequest, 'post');
const deleteReq = jest.spyOn(QorusRequest, 'deleteReq');

beforeEach(() => {
  post.mockReset();
  deleteReq.mockReset();
  deleteReq.mockResolvedValue(undefined as never);
});

afterAll(() => {
  jest.restoreAllMocks();
});

describe('Zendesk new_ticket', () => {
  const trigger = newTicket as any;
  const context = { conn_opts: { token: 'invented', subdomain: 'acme' }, opts: {} };
  const deleted = () => deleteReq.mock.calls.map(([request]) => (request as any).path).sort();

  it('registers a webhook and a trigger, and the stop deletes both', async () => {
    post.mockResolvedValueOnce({ data: { webhook: { id: 'w1' } } } as never);
    post.mockResolvedValueOnce({ data: { trigger: { id: 't1' } } } as never);
    const regInfo = await trigger.webhook_register(context, url);
    expect(regInfo).toEqual({ webhook: { id: 'w1' }, trigger: { id: 't1' } });
    expect(deleteReq).not.toHaveBeenCalled();

    await trigger.webhook_deregister(context, url, regInfo);
    expect(deleted()).toEqual(['/api/v2/triggers/t1', '/api/v2/webhooks/w1']);
  });

  it('deletes the webhook if the trigger is refused', async () => {
    post.mockResolvedValueOnce({ data: { webhook: { id: 'w1' } } } as never);
    post.mockRejectedValueOnce(new Error('trigger refused'));
    await expect(trigger.webhook_register(context, url)).rejects.toThrow('trigger refused');
    expect(deleted()).toEqual(['/api/v2/webhooks/w1']);
  });

  it('raises the error of the trigger also if the webhook cannot be deleted', async () => {
    post.mockResolvedValueOnce({ data: { webhook: { id: 'w1' } } } as never);
    post.mockRejectedValueOnce(new Error('trigger refused'));
    deleteReq.mockRejectedValueOnce(new Error('delete refused'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(trigger.webhook_register(context, url)).rejects.toThrow('trigger refused');
    expect(deleteReq).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([
      [
        'The Zendesk webhook of a failed registration is left, as it could not be deleted: delete refused',
      ],
    ]);
  });

  it('deletes nothing if the webhook itself is refused', async () => {
    post.mockRejectedValueOnce(new Error('webhook refused'));
    await expect(trigger.webhook_register(context, url)).rejects.toThrow('webhook refused');
    expect(post).toHaveBeenCalledTimes(1);
    expect(deleteReq).not.toHaveBeenCalled();
  });
});

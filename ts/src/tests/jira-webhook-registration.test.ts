// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The webhook of the Jira triggers: a webhook that Jira refuses is an error of the start.
// No request leaves the process.

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import issueCreated from '../apps/jira/triggers/issue-created.trigger';
import issueUpdated from '../apps/jira/triggers/issue-updated.trigger';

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

describe.each([
  ['issue_created', issueCreated],
  ['issue_updated', issueUpdated],
])('Jira %s', (action, jiraTrigger) => {
  const trigger = jiraTrigger as any;
  const context = {
    conn_opts: { token: 'invented', cloud_id: 'cloud' },
    opts: { project: 'PRJ' },
  };
  const answer = (webhookRegistrationResult: unknown) =>
    post.mockResolvedValueOnce({ data: { webhookRegistrationResult } } as never);

  it('returns the ID of the webhook, which the stop deletes', async () => {
    answer([{ createdWebhookId: 1000 }]);
    const regInfo = await trigger.webhook_register(context, url);
    expect(regInfo).toEqual({ webhook: { id: 1000 } });
    expect(post.mock.calls[0][0]).toMatchObject({
      path: '/ex/jira/cloud/rest/api/3/webhook',
      data: {
        url,
        webhooks: [
          {
            name: `Webhook for jira:${action} by Qorus`,
            events: [`jira:${action}`],
            jqlFilter: 'project = PRJ',
          },
        ],
      },
    });

    await trigger.webhook_deregister(context, url, regInfo);
    expect(deleteReq.mock.calls[0][0]).toMatchObject({ data: { webhookIds: [1000] } });
  });

  it('raises the errors of a webhook that Jira refuses', async () => {
    answer([{ errors: ['first reason', 'second reason'] }]);
    await expect(trigger.webhook_register(context, url)).rejects.toThrow(
      'Jira did not register the webhook: first reason; second reason'
    );
    expect(deleteReq).not.toHaveBeenCalled();
  });

  it('raises errors that are no strings with their content', async () => {
    answer([{ errors: ['first reason', { code: 7 }] }]);
    await expect(trigger.webhook_register(context, url)).rejects.toThrow(
      'Jira did not register the webhook: first reason; {"code":7}'
    );
  });

  it('deletes a webhook that has an ID and errors', async () => {
    answer([{ createdWebhookId: 1000, errors: ['first reason'] }]);
    await expect(trigger.webhook_register(context, url)).rejects.toThrow('first reason');
    expect(deleteReq).toHaveBeenCalledTimes(1);
    expect(deleteReq.mock.calls[0][0]).toMatchObject({
      path: '/ex/jira/cloud/rest/api/3/webhook',
      data: { webhookIds: [1000] },
    });
  });

  it('raises the errors also if this webhook cannot be deleted', async () => {
    answer([{ createdWebhookId: 1000, errors: ['first reason'] }]);
    deleteReq.mockRejectedValueOnce(new Error('delete refused'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(trigger.webhook_register(context, url)).rejects.toThrow('first reason');
    expect(warn.mock.calls).toEqual([
      [
        'The Jira webhook of a failed registration is left, as it could not be deleted: delete refused',
      ],
    ]);
    warn.mockRestore();
  });

  it.each([[undefined], [[]], [[{}]], [[{ errors: [] }]]])(
    'raises an error for an answer without an ID: %j',
    async (result) => {
      answer(result);
      await expect(trigger.webhook_register(context, url)).rejects.toThrow(
        'the answer has no webhook ID'
      );
    }
  );

  it('accepts an empty list of errors with an ID', async () => {
    answer([{ createdWebhookId: 7, errors: [] }]);
    await expect(trigger.webhook_register(context, url)).resolves.toEqual({ webhook: { id: 7 } });
  });
});

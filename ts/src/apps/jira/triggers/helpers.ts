import { IQoreAppActionWithWebhookBase, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { apiPath } from '../../../global/helpers/path-id';

/** Deletes a webhook of the Jira site by its ID */
const deleteJiraWebhook = async (
  token: string,
  cloudId: string,
  webhookId: number
): Promise<void> => {
  await QorusRequest.deleteReq<any>(
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      data: {
        webhookIds: [webhookId],
      },
      path: apiPath`/ex/jira/${cloudId}/rest/api/3/webhook`,
    },
    {
      url: 'https://api.atlassian.com',
      endpointId: 'Jira',
    }
  );
};

/**
 * Returns the function that registers a webhook for an event of the issues in the project of the options
 *
 * Jira answers with status 200 also if it refuses the webhook; the errors are in the result then
 *
 * @param event - The Jira event, for example `jira:issue_created`
 */
export const createJiraWebhookRegistrar = (
  event: string
): IQoreAppActionWithWebhookBase['webhook_register'] => {
  return async (context, url) => {
    const token = context?.conn_opts?.token;
    const cloud_id = context?.conn_opts?.cloud_id;
    const project = context?.opts?.project;

    if (!token || !cloud_id || !project) {
      throw new Error('The token, cloud_id, and project are required to register Jira webhook');
    }

    const { data } = await QorusRequest.post<any>(
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        data: {
          url,
          webhooks: [
            {
              name: `Webhook for ${event} by Qorus`,
              events: [event],
              jqlFilter: `project = ${project}`,
            },
          ],
        },
        path: apiPath`/ex/jira/${cloud_id}/rest/api/3/webhook`,
      },
      {
        url: 'https://api.atlassian.com',
        endpointId: 'Jira',
      }
    );

    const result = data?.webhookRegistrationResult?.[0];
    const id = result?.createdWebhookId;

    if (result?.errors?.length || !id) {
      if (id) {
        // the caller does not get the ID, so nothing else can delete the webhook
        try {
          await deleteJiraWebhook(token, cloud_id, id);
        } catch (deleteError) {
          console.warn(
            `The Jira webhook of a failed registration is left, as it could not be deleted: ${deleteError?.message}`
          );
        }
      }

      const reason =
        [result?.errors ?? []]
          .flat()
          .map((error) => (typeof error === 'string' ? error : JSON.stringify(error)))
          .join('; ') || 'the answer has no webhook ID';
      throw new Error(`Jira did not register the webhook: ${reason}`);
    }

    return { webhook: { id } };
  };
};

export const deregisterJiraWebhook: IQoreAppActionWithWebhookBase['webhook_deregister'] = async (
  context,
  _url,
  regInfo
) => {
  const token = context?.conn_opts?.token;
  const cloud_id = context?.conn_opts?.cloud_id;

  if (!token || !cloud_id) {
    throw new Error('The token and cloud_id are required to deregister Jira webhook');
  }

  const { webhook } = regInfo;

  await deleteJiraWebhook(token, cloud_id, webhook.id);
};

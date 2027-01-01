import {
  EQoreAppActionCode,
  QoreAppCreator,
  QorusRequest,
  TQoreOptions,
} from '@qoretechnologies/ts-toolkit';
import { cloneDeep } from 'lodash';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { AZURE_DEVOPS_API_VERSION, AZURE_DEVOPS_APP_NAME, AzureDevOpsError } from '../constants';
import { getAzureDevOpsProjectAllowedValues } from '../helpers/get-project-allowed-values';
import { typedId } from '../helpers/typed-id';
import { DeregisterAzureDevOpsWebhook } from './constants';

const action = 'new_work_item';

const options = {
  project: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getAzureDevOpsProjectAllowedValues,
  },
  itemType: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    allowed_values: [
      { value: 'Task', display_name: 'Task' },
      { value: 'Epic', display_name: 'Epic' },
      { value: 'Issue', display_name: 'Issue' },
      { value: 'Bug', display_name: 'Bug' },
      { value: 'User Story', display_name: 'User Story' },
    ],
  },
} satisfies TQoreOptions;

const EXAMPLE_USER = {
  displayName: 'Example User',
  url: 'https://example.com/example-organization/_apis/Identities/00000000-0000-0000-0000-000000000004',
  _links: { avatar: { href: 'https://example.com/example-organization/avatars/example-user' } },
  id: '00000000-0000-0000-0000-000000000004',
  uniqueName: 'user@example.com',
  imageUrl: 'https://example.com/example-organization/avatars/example-user',
  descriptor: 'example-user',
};

const EXAMPLE_EVENT = {
  subscriptionId: '00000000-0000-0000-0000-000000000001',
  notificationId: 1,
  id: '00000000-0000-0000-0000-000000000002',
  eventType: 'workitem.created',
  publisherId: 'tfs',
  message: {
    text: 'Example work item 1 was created',
    html: '<b>Example work item 1</b> was created',
    markdown: '**Example work item 1** was created',
  },
  detailedMessage: {
    text: 'Example work item 1 was created by Example User',
    html: '<b>Example work item 1</b> was created by Example User',
    markdown: '**Example work item 1** was created by Example User',
  },
  resource: {
    id: 1,
    rev: 1,
    fields: {
      'System.AreaPath': 'Example Project',
      'System.TeamProject': 'Example Project',
      'System.IterationPath': 'Example Project\\Iteration 1',
      'System.WorkItemType': 'Bug',
      'System.State': 'New',
      'System.Reason': 'New defect reported',
      'System.CreatedDate': '2026-01-01T09:00:00.000Z',
      'System.CreatedBy': EXAMPLE_USER,
      'System.ChangedDate': '2026-01-01T09:00:00.000Z',
      'System.ChangedBy': EXAMPLE_USER,
      'System.Title': 'Example work item',
      'Microsoft.VSTS.Common.Severity': '3 - Medium',
    },
    multilineFieldsFormat: { 'System.Description': 'html' },
    _links: {
      self: { href: 'https://example.com/example-organization/_apis/wit/workItems/1' },
      workItemUpdates: {
        href: 'https://example.com/example-organization/_apis/wit/workItems/1/updates',
      },
      workItemRevisions: {
        href: 'https://example.com/example-organization/_apis/wit/workItems/1/revisions',
      },
      workItemType: {
        href: 'https://example.com/example-organization/_apis/wit/workItemTypes/Bug',
      },
      fields: { href: 'https://example.com/example-organization/_apis/wit/fields' },
    },
    url: 'https://example.com/example-organization/_apis/wit/workItems/1',
  },
  resourceVersion: '1.0',
  resourceContainers: {
    collection: { id: '00000000-0000-0000-0000-000000000005' },
    account: { id: '00000000-0000-0000-0000-000000000006' },
    project: { id: '00000000-0000-0000-0000-000000000007' },
  },
  createdDate: '2026-01-01T09:00:01.000Z',
};

const NewWorkItem = QoreAppCreator.createLocalizedTrigger({
  app: AZURE_DEVOPS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  options,
  webhook_register: async (context, url) => {
    const { token, organization, project } = getQoreContextRequiredValues({
      context,
      optionFields: ['project'],
      connectionFields: ['token', 'organization'],
      ErrorClass: AzureDevOpsError,
    });

    const { itemType } = context?.opts || {};

    try {
      const checkedProject = typedId(project, 'project');
      const subscriptionId = await createSubscription({
        token,
        organization,
        project: checkedProject,
        itemType,
        url,
      });

      return {
        subscriptionId,
      };
    } catch (error) {
      throw new AzureDevOpsError(
        `Failed to register webhook for ${humanizeNameTitle(action)}: ${error.message || error}`
      );
    }
  },
  webhook_deregister: DeregisterAzureDevOpsWebhook,
  get_example_event_data: () => cloneDeep(EXAMPLE_EVENT),

  event_info: {
    desc: 'Azure DevOps Work Item Created Event',
    type: {
      type: 'hash',
      fields: {
        subscriptionId: { type: 'string' },
        notificationId: { type: 'integer' },
        id: { type: 'string' },
        eventType: { type: 'string' },
        publisherId: { type: 'string' },
        message: {
          type: {
            type: 'hash',
            fields: {
              text: { type: 'string' },
              html: { type: 'string' },
              markdown: { type: 'string' },
            },
          },
        },
        detailedMessage: {
          type: {
            type: 'hash',
            fields: {
              text: { type: 'string' },
              html: { type: 'string' },
              markdown: { type: 'string' },
            },
          },
        },
        resource: {
          type: {
            type: 'hash',
            fields: {
              id: { type: 'integer' },
              rev: { type: 'integer' },
              fields: {
                type: {
                  type: 'hash',
                  fields: {
                    'System.AreaPath': { type: 'string' },
                    'System.TeamProject': { type: 'string' },
                    'System.IterationPath': { type: 'string' },
                    'System.WorkItemType': { type: 'string' },
                    'System.State': { type: 'string' },
                    'System.Reason': { type: 'string' },
                    'System.CreatedDate': { type: 'string' },
                    'System.CreatedBy': {
                      type: {
                        type: 'hash',
                        fields: {
                          displayName: { type: 'string' },
                          url: { type: 'string' },
                          _links: {
                            type: {
                              type: 'hash',
                              fields: {
                                avatar: {
                                  type: {
                                    type: 'hash',
                                    fields: {
                                      href: { type: 'string' },
                                    },
                                  },
                                },
                              },
                            },
                          },
                          id: { type: 'string' },
                          uniqueName: { type: 'string' },
                          imageUrl: { type: 'string' },
                          descriptor: { type: 'string' },
                        },
                      },
                    },
                    'System.ChangedDate': { type: 'string' },
                    'System.ChangedBy': {
                      type: {
                        type: 'hash',
                        fields: {
                          displayName: { type: 'string' },
                          url: { type: 'string' },
                          _links: {
                            type: {
                              type: 'hash',
                              fields: {
                                avatar: {
                                  type: {
                                    type: 'hash',
                                    fields: {
                                      href: { type: 'string' },
                                    },
                                  },
                                },
                              },
                            },
                          },
                          id: { type: 'string' },
                          uniqueName: { type: 'string' },
                          imageUrl: { type: 'string' },
                          descriptor: { type: 'string' },
                        },
                      },
                    },
                    'System.Title': { type: 'string' },
                    'Microsoft.VSTS.Common.Severity': { type: 'string' },
                    'WEF_EB329F44FE5F4A94ACB1DA153FDF38BA_Kanban.Column': { type: 'string' },
                  },
                },
              },
              multilineFieldsFormat: {
                type: {
                  type: 'hash',
                },
              },
              _links: {
                type: {
                  type: 'hash',
                  fields: {
                    self: {
                      type: {
                        type: 'hash',
                        fields: {
                          href: { type: 'string' },
                        },
                      },
                    },
                    workItemUpdates: {
                      type: {
                        type: 'hash',
                        fields: {
                          href: { type: 'string' },
                        },
                      },
                    },
                    workItemRevisions: {
                      type: {
                        type: 'hash',
                        fields: {
                          href: { type: 'string' },
                        },
                      },
                    },
                    workItemType: {
                      type: {
                        type: 'hash',
                        fields: {
                          href: { type: 'string' },
                        },
                      },
                    },
                    fields: {
                      type: {
                        type: 'hash',
                        fields: {
                          href: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
              url: { type: 'string' },
            },
          },
        },
        resourceVersion: { type: 'string' },
        resourceContainers: {
          type: {
            type: 'hash',
            fields: {
              collection: {
                type: {
                  type: 'hash',
                  fields: {
                    id: { type: 'string' },
                  },
                },
              },
              account: {
                type: {
                  type: 'hash',
                  fields: {
                    id: { type: 'string' },
                  },
                },
              },
              project: {
                type: {
                  type: 'hash',
                  fields: {
                    id: { type: 'string' },
                  },
                },
              },
            },
          },
        },
        createdDate: { type: 'string' },
      },
    },
  },
});

export default NewWorkItem;

const createSubscription = async (options: {
  token: string;
  organization: string;
  project: string;
  itemType?: string;
  url: string;
}) => {
  const { token, organization, project, itemType, url } = options;

  const subscription = {
    publisherId: 'tfs',
    eventType: 'workitem.created',
    resourceVersion: '1.0',
    consumerId: 'webHooks',
    consumerActionId: 'httpRequest',
    publisherInputs: {
      projectId: project,
      ...(itemType && { workItemType: itemType }),
    },
    consumerInputs: {
      url,
      httpHeaders: 'Content-Type: application/json',
      resourceDetailsToSend: 'all',
      messagesToSend: 'all',
      detailedMessagesToSend: 'all',
    },
  };

  const response = await QorusRequest.post<{ data: any }>(
    {
      path: '/_apis/hooks/subscriptions',
      params: {
        'api-version': AZURE_DEVOPS_API_VERSION,
      },
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      data: subscription,
    },
    {
      url: `https://dev.azure.com/${organization}`,
      endpointId: AZURE_DEVOPS_APP_NAME,
    }
  );

  const createdSubscription = response?.data;

  if (!createdSubscription?.id) {
    throw new Error('Failed to create subscription - no ID returned');
  }

  return createdSubscription.id;
};

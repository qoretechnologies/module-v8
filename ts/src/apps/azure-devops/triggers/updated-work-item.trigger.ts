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
import { getAzureDevOpsWorkItemFieldAllowedValues } from '../helpers/get-work-item-fields';

const action = 'updated_work_item';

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
  changedFields: {
    required: false,
    type: {
      type: 'list',
      element_type: 'string',
    },
    element_allowed_values_creatable: true,
    get_element_allowed_values: getAzureDevOpsWorkItemFieldAllowedValues,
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
  eventType: 'workitem.updated',
  event: {
    id: '00000000-0000-0000-0000-000000000002',
    eventType: 'workitem.updated',
    publisherId: 'tfs',
    message: {
      text: 'Example work item 1 was updated',
      html: '<b>Example work item 1</b> was updated',
      markdown: '**Example work item 1** was updated',
    },
    detailedMessage: {
      text: 'Example work item 1 was updated by Example User',
      html: '<b>Example work item 1</b> was updated by Example User',
      markdown: '**Example work item 1** was updated by Example User',
    },
    resource: {
      id: 2,
      workItemId: 1,
      rev: 2,
      revisedBy: EXAMPLE_USER,
      revisedDate: '9999-01-01T00:00:00.000Z',
      fields: {
        'System.Rev': { oldValue: '1', newValue: '2' },
        'System.AuthorizedDate': {
          oldValue: '2026-01-01T09:00:00.000Z',
          newValue: '2026-01-02T09:00:00.000Z',
        },
        'System.RevisedDate': {
          oldValue: '2026-01-02T09:00:00.000Z',
          newValue: '9999-01-01T00:00:00.000Z',
        },
        'System.State': { oldValue: 'New', newValue: 'Active' },
        'System.Reason': { oldValue: 'New defect reported', newValue: 'Approved' },
        'System.AssignedTo': {
          oldValue: 'Example User <user@example.com>',
          newValue: 'Second Example User <second.user@example.com>',
        },
        'System.ChangedDate': {
          oldValue: '2026-01-01T09:00:00.000Z',
          newValue: '2026-01-02T09:00:00.000Z',
        },
        'System.Watermark': { oldValue: '1', newValue: '2' },
        'Microsoft.VSTS.Common.Severity': { oldValue: '3 - Medium', newValue: '2 - High' },
      },
      _links: {
        self: { href: 'https://example.com/example-organization/_apis/wit/workItems/1/updates/2' },
        parent: { href: 'https://example.com/example-organization/_apis/wit/workItems/1' },
        workItemUpdates: {
          href: 'https://example.com/example-organization/_apis/wit/workItems/1/updates',
        },
      },
      url: 'https://example.com/example-organization/_apis/wit/workItems/1/updates/2',
      revision: {
        id: 1,
        rev: 2,
        fields: {
          'System.AreaPath': 'Example Project',
          'System.TeamProject': 'Example Project',
          'System.IterationPath': 'Example Project\\Iteration 1',
          'System.WorkItemType': 'Bug',
          'System.State': 'Active',
          'System.Reason': 'Approved',
          'System.CreatedDate': '2026-01-01T09:00:00.000Z',
          'System.CreatedBy': EXAMPLE_USER,
          'System.ChangedDate': '2026-01-02T09:00:00.000Z',
          'System.ChangedBy': EXAMPLE_USER,
          'System.Title': 'Example work item',
          'Microsoft.VSTS.Common.Severity': '2 - High',
        },
        multilineFieldsFormat: { 'System.Description': 'html' },
        url: 'https://example.com/example-organization/_apis/wit/workItems/1/revisions/2',
      },
    },
    resourceVersion: '1.0',
    resourceContainers: {
      collection: { id: '00000000-0000-0000-0000-000000000005' },
      account: { id: '00000000-0000-0000-0000-000000000006' },
      project: { id: '00000000-0000-0000-0000-000000000007' },
    },
    createdDate: '2026-01-02T09:00:01.000Z',
  },
  publisherId: 'tfs',
  consumerId: 'webHooks',
  consumerActionId: 'httpRequest',
  consumerInputs: { url: 'https://example.com/webhook' },
  publisherInputs: {
    projectId: '00000000-0000-0000-0000-000000000007',
    workItemType: 'Bug',
    changedFields: 'System.State',
  },
  queuedDate: '2026-01-02T09:00:02.000Z',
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

    const { itemType, changedFields } = context?.opts || {};

    try {
      const checkedProject = typedId(project, 'project');
      const subscriptionId = await createSubscription({
        token,
        organization,
        project: checkedProject,
        itemType,
        changedFields,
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
    desc: 'Azure DevOps Work Item Updated Event',
    type: {
      type: 'hash',
      fields: {
        eventType: { type: 'string' },
        event: {
          type: {
            type: 'hash',
            fields: {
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
                    workItemId: { type: 'integer' },
                    rev: { type: 'integer' },
                    revisedBy: {
                      type: {
                        type: 'hash',
                        fields: {
                          id: { type: 'string' },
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
                          uniqueName: { type: 'string' },
                          imageUrl: { type: 'string' },
                          descriptor: { type: 'string' },
                        },
                      },
                    },
                    revisedDate: { type: 'string' },
                    fields: {
                      type: {
                        type: 'hash',
                        fields: {
                          'System.Rev': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.AuthorizedDate': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.RevisedDate': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.State': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.Reason': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.AssignedTo': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.ChangedDate': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'System.Watermark': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                          'Microsoft.VSTS.Common.Severity': {
                            type: {
                              type: 'hash',
                              fields: {
                                oldValue: { type: 'string' },
                                newValue: { type: 'string' },
                              },
                            },
                          },
                        },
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
                          parent: {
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
                        },
                      },
                    },
                    url: { type: 'string' },
                    revision: {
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
                                'WEF_EB329F44FE5F4A94ACB1DA153FDF38BA_Kanban.Column': {
                                  type: 'string',
                                },
                              },
                            },
                          },
                          multilineFieldsFormat: {
                            type: {
                              type: 'hash',
                            },
                          },
                          url: { type: 'string' },
                        },
                      },
                    },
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
        publisherId: { type: 'string' },
        consumerId: { type: 'string' },
        consumerActionId: { type: 'string' },
        consumerInputs: {
          type: {
            type: 'hash',
            fields: {
              url: { type: 'string' },
            },
          },
        },
        publisherInputs: {
          type: {
            type: 'hash',
            fields: {
              projectId: { type: 'string' },
              workItemType: { type: 'string' },
              changedFields: { type: 'string' },
            },
          },
        },
        queuedDate: { type: 'string' },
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
  changedFields?: string[];
}) => {
  const { token, organization, project, itemType, url, changedFields } = options;

  const subscription = {
    publisherId: 'tfs',
    eventType: 'workitem.updated',
    resourceVersion: '1.0',
    consumerId: 'webHooks',
    consumerActionId: 'httpRequest',
    publisherInputs: {
      projectId: project,
      ...(itemType && { workItemType: itemType }),
      ...(changedFields && { changedFields: changedFields.join(',') }),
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

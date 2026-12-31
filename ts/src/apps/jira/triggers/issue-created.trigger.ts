import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { JIRA_APP_NAME } from '../constants';
import { getJiraIssueExampleData } from '../helpers/get-issue-example-data';
import { getJiraProjectIdAllowedValues } from '../helpers/get-project-id-allowed-values';
import { issueEventInfoType } from './event-info/issue.event-info';
import { createJiraWebhookRegistrar, deregisterJiraWebhook } from './helpers';

const jiraIssueCreatedTrigger = QoreAppCreator.createLocalizedTrigger({
  app: JIRA_APP_NAME,
  action: 'issue_created',
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  options: {
    project: {
      type: 'string',
      get_allowed_values: getJiraProjectIdAllowedValues,
      required: true,
    },
  },
  webhook_register: createJiraWebhookRegistrar('jira:issue_created'),
  get_example_event_data: getJiraIssueExampleData,
  webhook_deregister: deregisterJiraWebhook,
  event_info: {
    desc: 'Issue created event data',
    type: issueEventInfoType,
  },
});

export default jiraIssueCreatedTrigger;

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { apiPath } from '../../../global/helpers/path-id';
import { SENTRY_APP_NAME, SentryError } from '../constants';
import { SENTRY_MAX_PAGE_SIZE, sentryApiClient } from '../helpers/constants';
import { SentryIssueEventType } from './constants';

const action = 'new_organization_issue';

const options = {
  query: {
    type: 'string',
    required: false,
  },
  statsPeriod: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: '14d', display_name: '14 days' },
      { value: '24h', display_name: '24 hours' },
      { value: '30d', display_name: '30 days' },
      { value: '7d', display_name: '7 days' },
    ],
  },
} satisfies TQoreOptions;

const NewOrganizationIssue = QoreAppCreator.createLocalizedTrigger({
  app: SENTRY_APP_NAME,
  action,
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { token, organization } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token', 'organization'],
      ErrorClass: SentryError,
    });

    const { query, statsPeriod } = context.opts || {};

    const getItems = () => {
      return fetchLatestIssues({
        token,
        organization,
        query,
        statsPeriod,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: `sentry_${action}`,
      // the newest issues are listed first; before, the trigger asked for no order
      listLimit: SENTRY_MAX_PAGE_SIZE,
      listVersion: 2,
      previousListLimit: 0,
      uniqueField: 'id',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token, organization } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token', 'organization'],
      ErrorClass: SentryError,
    });

    const { query, statsPeriod } = context.opts || {};

    const issues = await fetchLatestIssues({
      token,
      organization,
      query,
      statsPeriod,
    });

    return issues?.length ? issues[0] : null;
  },
  event_info: {
    desc: 'Sentry New Organization Issue Trigger Event Info',
    type: SentryIssueEventType,
  },
});

const fetchLatestIssues = async (options: {
  token: string;
  organization: string;
  query?: string;
  statsPeriod?: string;
}): Promise<Record<string, any>[]> => {
  const { token, organization, query, statsPeriod } = options;

  try {
    const response = await sentryApiClient<{
      items: Record<string, any>[];
      links: {
        next?: { url: string; cursor: string; results: string };
        previous?: { url: string; cursor: string; results: string };
      };
    }>({
      path: apiPath`/api/0/organizations/${organization}/issues/`,
      method: 'GET',
      params: {
        ...(query && { query }),
        ...(statsPeriod && { statsPeriod }),
        sort: 'new',
        limit: SENTRY_MAX_PAGE_SIZE.toString(),
      },
      token,
    });

    return response.items || [];
  } catch (error) {
    throw new SentryError(`Failed to fetch latest issues: ${error.message || error}`);
  }
};

export default NewOrganizationIssue;

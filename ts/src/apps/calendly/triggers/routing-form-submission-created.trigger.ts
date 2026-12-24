import { EQoreAppActionCode, QoreAppCreator, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { cloneDeep, last } from 'lodash';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { Debugger } from '../../../utils/Debugger';
import { CALENDLY_APP_NAME, CalendlyError } from '../constants';
import { fetchCalendlyData } from '../helpers/constants';
import { getCalendlyOrganizationDefaultValue } from '../helpers/get-organization-default-value';

const EXAMPLE_EVENT = {
  created_at: '2026-01-01T10:00:00.000000Z',
  created_by: 'https://api.calendly.com/users/EXAMPLE-USER',
  event: 'routing_form_submission.created',
  payload: {
    created_at: '2026-01-01T09:00:00.000000Z',
    questions_and_answers: [
      {
        answer: 'Example answer',
        question: 'Example question',
        question_uuid: '00000000-0000-0000-0000-000000000001',
      },
    ],
    result: {
      type: 'custom_message',
      value: { headline: 'Example headline', body: 'Example message' },
    },
    routing_form: 'https://api.calendly.com/routing_forms/EXAMPLE-FORM',
    submitter: 'https://api.calendly.com/scheduled_events/EXAMPLE-EVENT/invitees/EXAMPLE-INVITEE',
    submitter_type: 'Invitee',
    tracking: {
      utm_campaign: 'example-campaign',
      utm_source: 'example-source',
      utm_medium: 'example-medium',
      utm_content: 'example-content',
      utm_term: 'example-term',
      salesforce_uuid: 'example-salesforce-uuid',
    },
    updated_at: '2026-01-01T09:00:00.000000Z',
    uri: 'https://api.calendly.com/routing_form_submissions/EXAMPLE-SUBMISSION',
  },
};

const CalendlyNewFormSubmissionCreated = QoreAppCreator.createLocalizedTrigger({
  action: 'new_form_submission_created',
  app: CALENDLY_APP_NAME,
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  webhook_register: async (context, url) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: CalendlyError,
    });

    const organization = await getCalendlyOrganizationDefaultValue(context);

    const data = await fetchCalendlyData<{ resource: { uri: string } }>({
      token,
      method: 'POST',
      path: 'webhook_subscriptions',
      body: {
        url,
        organization,
        events: ['routing_form_submission.created'],
        scope: 'organization',
      },
    });

    return { webhook: data.resource };
  },
  webhook_deregister: async (context, _url, regInfo) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: CalendlyError,
    });

    const webhookUUID = last(regInfo?.webhook?.uri?.split('/')) || '';

    if (!webhookUUID) {
      throw new CalendlyError(
        'Webhook UUID not found in registration info while trying to deregister webhook.'
      );
    }

    await QorusRequest.deleteReq(
      {
        path: `/webhook_subscriptions/${webhookUUID}`,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      {
        url: 'https://api.calendly.com',
        endpointId: CALENDLY_APP_NAME,
      }
    );
  },
  get_example_event_data: async (context) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: CalendlyError,
    });

    const organization = await getCalendlyOrganizationDefaultValue(context);

    const requestData = {
      token,
      path: 'sample_webhook_data',
      params: {
        organization,
        event: 'routing_form_submission.created',
        scope: 'organization',
      },
    };

    try {
      return await fetchCalendlyData(requestData);
    } catch (error) {
      Debugger.log(
        'Failed to fetch example event data for routing form submission created trigger:',
        error
      );

      return cloneDeep(EXAMPLE_EVENT);
    }
  },
  event_info: {
    desc: 'New message event data',
    type: {
      type: 'hash',
      fields: {
        created_at: { type: 'string' },
        created_by: { type: 'string' },
        event: { type: 'string' },
        payload: {
          type: {
            type: 'hash',
            fields: {
              created_at: { type: 'string' },
              questions_and_answers: {
                type: {
                  type: 'list',
                  element_type: {
                    type: 'hash',
                    fields: {
                      answer: { type: 'string' },
                      question: { type: 'string' },
                      question_uuid: { type: 'string' },
                    },
                  },
                },
              },
              result: {
                type: {
                  type: 'hash',
                  fields: {
                    type: { type: 'string' },
                    value: {
                      type: {
                        type: 'hash',
                        fields: {
                          headline: { type: 'string' },
                          body: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
              routing_form: { type: 'string' },
              submitter: { type: 'string' },
              submitter_type: { type: 'string' },
              tracking: {
                type: {
                  type: 'hash',
                  fields: {
                    salesforce_uuid: { type: 'string' },
                    utm_campaign: { type: 'string' },
                    utm_content: { type: 'string' },
                    utm_medium: { type: 'string' },
                    utm_source: { type: 'string' },
                    utm_term: { type: 'string' },
                  },
                },
              },
              updated_at: { type: 'string' },
              uri: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

export default CalendlyNewFormSubmissionCreated;

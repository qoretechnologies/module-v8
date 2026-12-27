import {
  EQoreAppActionCode,
  QoreAppCreator,
  QorusRequest,
  TQoreOptions,
} from '@qoretechnologies/ts-toolkit';
import { cloneDeep, last } from 'lodash';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { CALENDLY_APP_NAME, CalendlyError } from '../constants';
import { CALENDLY_EXAMPLE_INVITEE, fetchCalendlyData } from '../helpers/constants';
import { getCalendlyGroupAllowedValues } from '../helpers/get-group-allowed-values';
import { Debugger } from '../../../utils/Debugger';

const groupRelatedOptions = {
  group: {
    type: 'string',
    required: true,
    get_allowed_values: getCalendlyGroupAllowedValues,
  },
} satisfies TQoreOptions;

const options = {
  scope: {
    type: 'string',
    required: true,
    get_dependent_options: (context) => {
      const scope = context?.opts?.scope;

      if (scope === 'group') return groupRelatedOptions;

      return {};
    },
    allowed_values: [
      { value: 'organization', display_name: 'Organization' },
      { value: 'user', display_name: 'User' },
      { value: 'group', display_name: 'Group' },
    ],
    default_value: 'organization',
    on_change: ['refetch'],
  },
} satisfies TQoreOptions;

const EXAMPLE_EVENT = {
  created_at: '2026-01-01T10:00:00.000000Z',
  created_by: 'https://api.calendly.com/users/EXAMPLE-USER',
  event: 'invitee_no_show.created',
  payload: {
    ...CALENDLY_EXAMPLE_INVITEE,
    cancellation: {
      canceled_by: 'Example Invitee',
      reason: 'Example reason',
      canceler_type: 'invitee',
      created_at: '2026-01-01T10:00:00.000000Z',
    },
    payment: {
      external_id: 'example-payment',
      provider: 'stripe',
      amount: 10,
      currency: 'EUR',
      terms: 'Example terms',
      successful: true,
    },
    no_show: {
      uri: 'https://api.calendly.com/invitee_no_shows/EXAMPLE-NO-SHOW',
      created_at: '2026-01-02T10:00:00.000000Z',
    },
    reconfirmation: {
      created_at: '2026-01-01T10:00:00.000000Z',
      confirmed_at: '2026-01-01T11:00:00.000000Z',
    },
    scheduled_event: {
      ...CALENDLY_EXAMPLE_INVITEE.scheduled_event,
      location: {
        ...CALENDLY_EXAMPLE_INVITEE.scheduled_event.location,
        additional_info: 'Example information',
      },
      cancellation: {
        canceled_by: 'Example Invitee',
        reason: 'Example reason',
        canceler_type: 'invitee',
        created_at: '2026-01-01T10:00:00.000000Z',
      },
    },
  },
};

const CalendlyInviteeNoShowCreated = QoreAppCreator.createLocalizedTrigger<
  typeof options & Partial<typeof groupRelatedOptions>
>({
  action: 'invitee_no_show_created',
  app: CALENDLY_APP_NAME,
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  options,
  webhook_register: async (context, url) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: CalendlyError,
    });

    const scope = context?.opts?.scope || 'organization';
    const group = context?.opts?.group;
    const userData = await fetchCalendlyData<{ current_organization: string; uri: string }>({
      token,
      object: 'resource',
      path: `users/me`,
    });
    const user = userData.uri;
    const organization = userData.current_organization;

    const data = await fetchCalendlyData<{ resource: { uri: string } }>({
      token,
      method: 'POST',
      path: 'webhook_subscriptions',
      body: {
        url,
        events: ['invitee_no_show.created'],
        scope,
        ...(scope === 'organization' && { organization }),
        ...(scope === 'user' && { user, organization }),
        ...(scope === 'group' && { group, organization }),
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

    const scope = context?.opts?.scope || 'organization';
    const group = context?.opts?.group;
    const userData = await fetchCalendlyData<{ current_organization: string; uri: string }>({
      token,
      object: 'resource',
      path: `users/me`,
    });
    const user = userData.uri;
    const organization = userData.current_organization;

    const requestData = {
      token,
      path: 'sample_webhook_data',
      params: {
        event: 'invitee_no_show.created',
        scope,
        ...(scope === 'organization' && { organization }),
        ...(scope === 'user' && { user, organization }),
        ...(scope === 'group' && { group, organization }),
      },
    };

    try {
      return await fetchCalendlyData(requestData);
    } catch (error) {
      Debugger.log(
        'Failed to fetch example event data for invitee no-show created trigger:',
        error
      );

      return cloneDeep(EXAMPLE_EVENT);
    }
  },
  event_info: {
    desc: 'Invitee no-show created event data',
    type: {
      type: 'hash',
      fields: {
        event: { type: 'string' },
        created_at: { type: 'string' },
        created_by: { type: 'string' },
        payload: {
          type: {
            type: 'hash',
            fields: {
              uri: { type: 'string' },
              email: { type: 'string' },
              first_name: { type: 'string' },
              last_name: { type: 'string' },
              name: { type: 'string' },
              status: { type: 'string' },
              questions_and_answers: {
                type: {
                  type: 'list',
                  element_type: {
                    type: 'hash',
                    fields: {
                      question: { type: 'string' },
                      answer: { type: 'string' },
                      position: { type: 'number' },
                    },
                  },
                },
              },
              timezone: { type: 'string' },
              event: { type: 'string' },
              created_at: { type: 'string' },
              updated_at: { type: 'string' },
              tracking: {
                type: {
                  type: 'hash',
                  fields: {
                    utm_campaign: { type: 'string' },
                    utm_source: { type: 'string' },
                    utm_medium: { type: 'string' },
                    utm_content: { type: 'string' },
                    utm_term: { type: 'string' },
                    salesforce_uuid: { type: 'string' },
                  },
                },
              },
              text_reminder_number: { type: 'string' },
              rescheduled: { type: 'bool' },
              old_invitee: { type: 'string' },
              new_invitee: { type: 'string' },
              cancel_url: { type: 'string' },
              reschedule_url: { type: 'string' },
              routing_form_submission: { type: 'string' },
              cancellation: {
                type: {
                  type: 'hash',
                  fields: {
                    canceled_by: { type: 'string' },
                    reason: { type: 'string' },
                    canceler_type: { type: 'string' },
                    created_at: { type: 'string' },
                  },
                },
              },
              payment: {
                type: {
                  type: 'hash',
                  fields: {
                    external_id: { type: 'string' },
                    provider: { type: 'string' },
                    amount: { type: 'number' },
                    currency: { type: 'string' },
                    terms: { type: 'string' },
                    successful: { type: 'bool' },
                  },
                },
              },
              no_show: {
                type: {
                  type: 'hash',
                  fields: {
                    uri: { type: 'string' },
                    created_at: { type: 'string' },
                  },
                },
              },
              reconfirmation: {
                type: {
                  type: 'hash',
                  fields: {
                    created_at: { type: 'string' },
                    confirmed_at: { type: 'string' },
                  },
                },
              },
              scheduling_method: { type: 'string' },
              invitee_scheduled_by: { type: 'string' },
              scheduled_event: {
                type: {
                  type: 'hash',
                  fields: {
                    uri: { type: 'string' },
                    name: { type: 'string' },
                    meeting_notes_plain: { type: 'string' },
                    meeting_notes_html: { type: 'string' },
                    status: { type: 'string' },
                    start_time: { type: 'string' },
                    end_time: { type: 'string' },
                    event_type: { type: 'string' },
                    location: {
                      type: {
                        type: 'hash',
                        fields: {
                          type: { type: 'string' },
                          location: { type: 'string' },
                          additional_info: { type: 'string' },
                        },
                      },
                    },
                    invitees_counter: {
                      type: {
                        type: 'hash',
                        fields: {
                          total: { type: 'number' },
                          active: { type: 'number' },
                          limit: { type: 'number' },
                        },
                      },
                    },
                    created_at: { type: 'string' },
                    updated_at: { type: 'string' },
                    event_memberships: {
                      type: {
                        type: 'list',
                        element_type: {
                          type: 'hash',
                          fields: {
                            user: { type: 'string' },
                            user_email: { type: 'string' },
                            user_name: { type: 'string' },
                          },
                        },
                      },
                    },
                    event_guests: {
                      type: {
                        type: 'list',
                        element_type: {
                          type: 'hash',
                          fields: {
                            email: { type: 'string' },
                            created_at: { type: 'string' },
                            updated_at: { type: 'string' },
                          },
                        },
                      },
                    },
                    cancellation: {
                      type: {
                        type: 'hash',
                        fields: {
                          canceled_by: { type: 'string' },
                          reason: { type: 'string' },
                          canceler_type: { type: 'string' },
                          created_at: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

export default CalendlyInviteeNoShowCreated;

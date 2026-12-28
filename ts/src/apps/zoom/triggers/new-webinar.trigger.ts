import { withRequestStatus } from '../../../global/helpers/poll-report';
import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { ZOOM_APP_NAME, ZoomError } from '../constants';
import { listZoomItemsForTrigger } from '../helpers/list-for-trigger';

type ZoomWebinar = {
  agenda: string;
  created_at: string;
  duration: number;
  host_id: string;
  id: number;
  is_simulive: boolean;
  join_url: string;
  start_time: string;
  timezone: string;
  topic: string;
  type: number;
  uuid: string;
};

const webinarTypeNames: Record<number, string> = {
  5: 'Webinar',
  6: 'Recurring Webinar with no fixed time',
  9: 'Recurring Webinar with fixed time',
};

const ZoomNewWebinarTrigger = QoreAppCreator.createLocalizedTrigger({
  app: ZOOM_APP_NAME,
  action: 'new_webinar',
  action_code: EQoreAppActionCode.EVENT,
  event_function: async (context, update, should_stop) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: ZoomError,
    });

    const getItems = () => {
      return fetchLatestWebinars(token);
    };

    await pollCreatedItemsForTrigger({
      trigger_name: 'zoom_new_webinar',
      // all pages are read; before, only the first one was
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      listVersion: 2,
      uniqueField: 'id',
      createdDateField: 'created_at',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: ZoomError,
    });

    const webinars = await fetchLatestWebinars(token);

    return webinars?.length > 0 ? webinars[0] : null;
  },
  event_info: {
    desc: 'Zoom New Webinar Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        id: {
          type: 'number',
        },
        uuid: {
          type: 'string',
        },
        host_id: {
          type: 'string',
        },
        topic: {
          type: 'string',
        },
        agenda: {
          type: 'string',
        },
        type: {
          type: 'number',
        },
        start_time: {
          type: 'string',
        },
        duration: {
          type: 'number',
        },
        timezone: {
          type: 'string',
        },
        created_at: {
          type: 'string',
        },
        join_url: {
          type: 'string',
        },
        registration_url: {
          type: 'string',
        },
        attendees_count: {
          type: 'number',
        },
        webinar_type_name: {
          type: 'string',
        },
      },
    },
  },
});

export default ZoomNewWebinarTrigger;

const fetchLatestWebinars = async (token: string) => {
  try {
    const webinars = await listZoomItemsForTrigger<ZoomWebinar>({
      path: `/users/me/webinars`,
      object: 'webinars',
      label: 'webinars',
      token,
      params: { type: 'upcoming' },
    });

    return webinars.map((webinar) => ({
      ...webinar,
      webinar_type_name: webinarTypeNames[webinar.type] || 'Unknown Webinar Type',
    }));
  } catch (error) {
    if (error instanceof ZoomError) {
      throw error;
    }

    throw withRequestStatus(
      new ZoomError(`Failed to fetch latest webinars: ${error.message || error}`),
      error
    );
  }
};

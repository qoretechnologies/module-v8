import { TQoreRequestDataConverterFunction } from '@qoretechnologies/ts-toolkit';
import { buildAppSchemaActions } from '../../../schema-cache/app-actions';
import { TAppAllowedPaths } from '../../../global/helpers';
import { ZOOM_APP_NAME, ZOOM_UUID_OPTION_DESCRIPTIONS } from '../constants';
import { checkZoomOccurrenceId } from '../helpers/check-occurrence-id';
import { convertZoomEventTimes } from '../helpers/dates';
import { getZoomMeetingIDAllowedValues } from '../helpers/get-meeting-id-allowed-values';
import { getZoomWebinarIdAllowedValues } from '../helpers/get-webinar-id-allowed-values';
import { ZoomTimezoneAllowedValues } from '../helpers/get-timezone-allowed-values';
import { getZoomMeetingTemplateIdAllowedValues } from '../helpers/get-meeting-template-allowed-values';
import { getZoomMeetingOccurrenceIdAllowedValues } from '../helpers/get-meeting-occurrence-id-allowed-values';
import { getZoomWebinarTemplateIdAllowedValues } from '../helpers/get-webinar-template-allowed-values';
import { getZoomWebinarOccurrenceIdAllowedValues } from '../helpers/get-webinar-occurrence-id-allowed-values';
import { getZoomWebinarTrackingSourceIdAllowedValues } from '../helpers/get-webinar-tracking-source-allowed-values';

/** An update of a meeting or a webinar: of one occurrence if one is given, never of the series by an empty ID */
const convertZoomEventChange: TQoreRequestDataConverterFunction = (request, context) =>
  convertZoomEventTimes(checkZoomOccurrenceId(request), context);

export const ZOOM_MEETINGS_ALLOWED_PATHS = {
  '/users/{userId}/recordings': {
    GET: {
      override_options: {
        userId: {
          default_value: 'me',
        },
        meeting_id: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
        },
      },
    },
  },

  // Meetings
  '/users/{userId}/meetings': {
    POST: {
      request_data_converter: convertZoomEventTimes,
      override_options: {
        userId: {
          default_value: 'me',
        },
        template_id: {
          get_allowed_values: getZoomMeetingTemplateIdAllowedValues,
        },
        timezone: {
          allowed_values: ZoomTimezoneAllowedValues,
        },
        topic: {
          required: true,
        },
      },
    },
    GET: {
      override_options: {
        userId: {
          default_value: 'me',
        },
        timezone: {
          allowed_values: ZoomTimezoneAllowedValues,
        },
      },
    },
  },
  '/meetings/{meetingId}': {
    GET: {
      override_options: {
        meetingId: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['meetingId'],
          get_allowed_values: getZoomMeetingOccurrenceIdAllowedValues,
        },
      },
    },
    PATCH: {
      request_data_converter: convertZoomEventChange,
      override_options: {
        meetingId: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['meetingId'],
          get_allowed_values: getZoomMeetingOccurrenceIdAllowedValues,
        },
        template_id: {
          get_allowed_values: getZoomMeetingTemplateIdAllowedValues,
        },
        timezone: {
          allowed_values: ZoomTimezoneAllowedValues,
        },
      },
    },
    DELETE: {
      request_data_converter: checkZoomOccurrenceId,
      override_options: {
        meetingId: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['meetingId'],
          get_allowed_values: getZoomMeetingOccurrenceIdAllowedValues,
        },
      },
    },
  },
  '/past_meetings/{meetingId}/participants': {
    GET: {
      double_encoded_path_vars: ['meetingId'],
      override_options: {
        meetingId: {
          desc: ZOOM_UUID_OPTION_DESCRIPTIONS.pastMeeting,
          get_allowed_values: getZoomMeetingIDAllowedValues,
        },
      },
    },
  },
  '/meetings/{meetingId}/meeting_summary': {
    GET: {
      double_encoded_path_vars: ['meetingId'],
      override_options: {
        meetingId: {
          desc: ZOOM_UUID_OPTION_DESCRIPTIONS.meetingSummary,
          get_allowed_values: getZoomMeetingIDAllowedValues,
        },
      },
    },
  },
  '/meetings/{meetingId}/recordings': {
    GET: {
      double_encoded_path_vars: ['meetingId'],
      override_options: {
        meetingId: {
          desc: ZOOM_UUID_OPTION_DESCRIPTIONS.recordings,
          get_allowed_values: getZoomMeetingIDAllowedValues,
        },
        include_fields: {
          allowed_values: [
            {
              value: 'download_access_token',
              display_name: 'Download Access Token',
            },
          ],
        },
        ttl: {
          depends_on: ['include_fields'],
        },
      },
    },
    DELETE: {
      double_encoded_path_vars: ['meetingId'],
      override_options: {
        meetingId: {
          desc: ZOOM_UUID_OPTION_DESCRIPTIONS.recordings,
          get_allowed_values: async (context) => {
            const [meetings, webinars] = await Promise.all([
              getZoomMeetingIDAllowedValues(context),
              getZoomWebinarIdAllowedValues(context),
            ]);

            return [...meetings, ...webinars];
          },
        },
      },
    },
  },
  '/meetings/{meetingId}/registrants': {
    GET: {
      override_options: {
        meetingId: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['meetingId'],
          get_allowed_values: getZoomMeetingOccurrenceIdAllowedValues,
        },
      },
    },
    POST: {
      override_options: {
        meetingId: {
          get_allowed_values: getZoomMeetingIDAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_ids: {
          get_element_allowed_values: getZoomMeetingOccurrenceIdAllowedValues,
          depends_on: ['meetingId'],
        },
      },
    },
  },

  // Webinars
  '/users/{userId}/webinars': {
    POST: {
      request_data_converter: convertZoomEventTimes,
      override_options: {
        userId: {
          default_value: 'me',
        },
        template_id: {
          get_allowed_values: getZoomWebinarTemplateIdAllowedValues,
        },
        timezone: {
          allowed_values: ZoomTimezoneAllowedValues,
        },
      },
    },
    GET: {
      override_options: {
        userId: {
          default_value: 'me',
        },
      },
    },
  },
  '/webinars/{webinarId}': {
    GET: {
      double_encoded_path_vars: ['webinarId'],
      override_options: {
        webinarId: {
          get_allowed_values: getZoomWebinarIdAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['webinarId'],
          get_allowed_values: getZoomWebinarOccurrenceIdAllowedValues,
        },
      },
    },
    PATCH: {
      request_data_converter: convertZoomEventChange,
      override_options: {
        webinarId: {
          get_allowed_values: getZoomWebinarIdAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['webinarId'],
          get_allowed_values: getZoomWebinarOccurrenceIdAllowedValues,
        },
        timezone: {
          allowed_values: ZoomTimezoneAllowedValues,
        },
      },
    },
    DELETE: {
      request_data_converter: checkZoomOccurrenceId,
      override_options: {
        webinarId: {
          get_allowed_values: getZoomWebinarIdAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['webinarId'],
          get_allowed_values: getZoomWebinarOccurrenceIdAllowedValues,
        },
      },
    },
  },
  '/past_webinars/{webinarId}/participants': {
    GET: {
      double_encoded_path_vars: ['webinarId'],
      override_options: {
        webinarId: {
          desc: ZOOM_UUID_OPTION_DESCRIPTIONS.pastWebinar,
          get_allowed_values: getZoomWebinarIdAllowedValues,
        },
      },
    },
  },
  '/webinars/{webinarId}/registrants': {
    GET: {
      override_options: {
        webinarId: {
          get_allowed_values: getZoomWebinarIdAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_id: {
          depends_on: ['webinarId'],
          get_allowed_values: getZoomWebinarOccurrenceIdAllowedValues,
        },
      },
    },
    POST: {
      override_options: {
        webinarId: {
          get_allowed_values: getZoomWebinarIdAllowedValues,
          on_change: ['refetch'],
        },
        occurrence_ids: {
          get_element_allowed_values: getZoomWebinarOccurrenceIdAllowedValues,
          depends_on: ['webinarId'],
        },
        source_id: {
          depends_on: ['webinarId'],
          get_allowed_values: getZoomWebinarTrackingSourceIdAllowedValues,
        },
      },
    },
  },
} satisfies TAppAllowedPaths;

export const ZOOM_MEETINGS_ACTIONS = buildAppSchemaActions('zoom', {
  allowedPaths: ZOOM_MEETINGS_ALLOWED_PATHS,
  schemaPath: 'meetings',
  app: ZOOM_APP_NAME,
});

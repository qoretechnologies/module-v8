import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { RecordingListInstanceEachOptions } from 'twilio/lib/rest/api/v2010/account/recording';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { TWILIO_APP_NAME, TwilioError } from '../constants';
import { createTwilioClient, listTwilioItems, TWILIO_MAX_PAGE_SIZE } from '../helpers/constants';
import { getTwilioCallAllowedValues } from '../helpers/get-call-allowed-values';
import { TwilioTranscriptionResponseType } from '../response-types/transcription';

const TwilioNewTranscriptionTrigger = QoreAppCreator.createLocalizedTrigger({
  app: TWILIO_APP_NAME,
  action: 'new_transcription',
  action_code: EQoreAppActionCode.EVENT,
  options: {
    callSid: {
      type: 'string',
      required: false,
      get_allowed_values: getTwilioCallAllowedValues,
    },
    conferenceSid: {
      type: 'string',
      required: false,
    },
  },
  event_function: async (context, update, should_stop) => {
    const { username, password } = getQoreContextRequiredValues({
      context,
      connectionFields: ['username', 'password'],
      ErrorClass: TwilioError,
    });

    const callSid = context.opts?.callSid;
    const conferenceSid = context.opts?.conferenceSid;

    const getItems = () => {
      return fetchLatestTranscriptions(username, password, {
        callSid,
        conferenceSid,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: 'twilio_new_transcription',
      // all transcriptions are listed; before, only the ones of recordings that were made after the last poll were
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      listVersion: 2,
      previousListLimit: 0,
      uniqueField: 'sid',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { username, password } = getQoreContextRequiredValues({
      context,
      connectionFields: ['username', 'password'],
      ErrorClass: TwilioError,
    });

    const callSid = context.opts?.callSid;
    const conferenceSid = context.opts?.conferenceSid;

    const transcriptions = await fetchLatestTranscriptions(username, password, {
      callSid,
      conferenceSid,
      limit: 1,
    });

    return transcriptions?.length ? transcriptions[0] : null;
  },
  event_info: {
    desc: 'Twilio New Transcription Trigger Event Info',
    type: TwilioTranscriptionResponseType,
  },
});

/**
 * Lists the transcriptions of all recordings of a call or a conference, or of the account.
 *
 * A transcription is ready some time after its recording, so the recordings are not limited to the new ones.
 */
const fetchLatestTranscriptions = async (
  username: string,
  password: string,
  options: {
    callSid?: string;
    conferenceSid?: string;
    limit?: number;
  }
) => {
  const { callSid, conferenceSid, limit = DEFAULT_TRIGGER_LIST_LIMIT } = options;
  const pageSize = Math.min(limit, TWILIO_MAX_PAGE_SIZE);

  try {
    const client = createTwilioClient(username, password);

    if (!callSid && !conferenceSid) {
      return await listTwilioItems(client.transcriptions, 'transcriptions', { limit, pageSize });
    }

    const recordingListOptions: RecordingListInstanceEachOptions = {
      ...(callSid && { callSid }),
      ...(conferenceSid && { conferenceSid }),
      limit: DEFAULT_TRIGGER_LIST_LIMIT,
      pageSize: TWILIO_MAX_PAGE_SIZE,
    };

    const recordings = await listTwilioItems(client.recordings, 'recordings', recordingListOptions);
    const transcriptions: any[] = [];

    for (const recording of recordings) {
      if (transcriptions.length >= limit) {
        break;
      }

      transcriptions.push(
        ...(await listTwilioItems(
          client.recordings(recording.sid).transcriptions,
          'transcriptions',
          { limit, pageSize }
        ))
      );
    }

    return transcriptions.slice(0, limit);
  } catch (error) {
    throw new TwilioError(`Failed to fetch latest transcriptions: ${error.message || error}`);
  }
};

export default TwilioNewTranscriptionTrigger;

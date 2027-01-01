import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { RecordingListInstanceEachOptions } from 'twilio/lib/rest/api/v2010/account/recording';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { TWILIO_APP_NAME, TwilioError } from '../constants';
import { createTwilioClient, listTwilioItems, TWILIO_MAX_PAGE_SIZE } from '../helpers/constants';
import { TwilioRecordingResponseType } from '../response-types/recording';
import { getTwilioCallAllowedValues } from '../helpers/get-call-allowed-values';

const TwilioNewRecordingTrigger = QoreAppCreator.createLocalizedTrigger({
  app: TWILIO_APP_NAME,
  action: 'new_recording',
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

    let lastPollTime = new Date().toISOString();

    const updateLastPollTime = (lastPoll: Date) => {
      lastPollTime = lastPoll.toISOString();
    };

    const getItems = () => {
      return fetchLatestRecordings(username, password, {
        callSid,
        conferenceSid,
        dateCreatedAfter: lastPollTime,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: 'twilio_new_recording',
      // all recordings since the last poll are read
      listLimit: Infinity,
      uniqueField: 'sid',
      getItems,
      updateLastPollTime,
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

    const recordings = await fetchLatestRecordings(username, password, {
      callSid,
      conferenceSid,
      limit: 1,
    });

    return recordings?.length ? recordings[0] : null;
  },
  event_info: {
    desc: 'Twilio New Recording Trigger Event Info',
    type: TwilioRecordingResponseType,
  },
});

const fetchLatestRecordings = async (
  username: string,
  password: string,
  options: {
    callSid?: string;
    conferenceSid?: string;
    dateCreatedAfter?: string;
    limit?: number;
  }
) => {
  try {
    const client = createTwilioClient(username, password);

    const listOptions: RecordingListInstanceEachOptions = {
      ...(options.callSid && { callSid: options.callSid }),
      ...(options.conferenceSid && { conferenceSid: options.conferenceSid }),
      ...(options.dateCreatedAfter && { dateCreatedAfter: new Date(options.dateCreatedAfter) }),
      // without a limit all pages are read: the next poll asks from the time of this one on
      ...(options.limit ? { limit: options.limit } : { pageSize: TWILIO_MAX_PAGE_SIZE }),
    };

    return await listTwilioItems(client.recordings, 'recordings', listOptions);
  } catch (error) {
    throw new TwilioError(`Failed to fetch latest recordings: ${error.message || error}`);
  }
};

export default TwilioNewRecordingTrigger;

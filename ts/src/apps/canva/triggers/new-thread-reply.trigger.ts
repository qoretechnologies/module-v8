import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { listItemsForTrigger } from '../../../global/helpers/list-for-trigger';
import { apiPath } from '../../../global/helpers/path-id';
import { CANVA_APP_NAME, CanvaError } from '../constants';
import { CANVA_MAX_PAGE_SIZE, canvaApiClient, TCanvaPage } from '../helpers/constants';
import { getCanvaDesignAllowedValues } from '../helpers/get-design-allowed-values';
import { typedId } from '../helpers/typed-id';

const trigger = 'new_thread_reply';

const options = {
  design: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getCanvaDesignAllowedValues,
  },
  thread: {
    type: 'string',
    required: true,
  },
} satisfies TQoreOptions;

const newThreadReply = QoreAppCreator.createLocalizedTrigger<typeof options>({
  app: CANVA_APP_NAME,
  action: trigger,
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { token, design, thread } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['design', 'thread'],
      ErrorClass: CanvaError,
    });

    const designId = typedId(design, 'design');
    const threadId = typedId(thread, 'thread');

    const getItems = () => {
      return fetchLatestThreadReplies({
        token,
        design: designId,
        thread: threadId,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: `canva_${trigger}`,
      // all pages are read; before, only the first one was
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      listVersion: 2,
      uniqueField: 'id',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token, design, thread } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['design', 'thread'],
      ErrorClass: CanvaError,
    });

    const replies = await fetchLatestThreadReplies({
      token,
      design: typedId(design, 'design'),
      thread: typedId(thread, 'thread'),
    });

    return replies?.length ? replies[0] : null;
  },
  event_info: {
    desc: 'Canva New Thread Reply Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        id: { type: 'string' },
        design_id: { type: 'string' },
        thread_id: { type: 'string' },
        author: {
          type: {
            type: 'hash',
            fields: {
              id: { type: 'string' },
              display_name: { type: 'string' },
            },
          },
        },
        content: {
          type: {
            type: 'hash',
            fields: {
              plaintext: { type: 'string' },
              markdown: { type: 'string' },
            },
          },
        },
        mentions: {
          type: {
            type: 'hash',
          },
        },
        created_at: { type: 'integer' },
        updated_at: { type: 'integer' },
      },
    },
  },
});

const fetchLatestThreadReplies = async (options: {
  token: string;
  design: string;
  thread: string;
}): Promise<Array<Record<string, any>>> => {
  const { token, design, thread } = options;

  try {
    return await listItemsForTrigger(async (next) => {
      const replies = await canvaApiClient<TCanvaPage>({
        path: apiPath`designs/${typedId(design, 'design')}/comments/${typedId(thread, 'thread')}/replies`,
        method: 'GET',
        params: {
          limit: CANVA_MAX_PAGE_SIZE.toString(),
          ...(next && { continuation: next }),
        },
        token,
      });

      return { items: replies.items, next: replies.continuation };
    });
  } catch (error) {
    throw new CanvaError(`Failed to fetch latest replies: ${error.message || error}`);
  }
};

export default newThreadReply;

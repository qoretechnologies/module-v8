import { GetTopicAttributesCommand, ListTopicsCommand, SNSClient } from '@aws-sdk/client-sns';
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { listItemsForTrigger } from '../../../global/helpers/list-for-trigger';
import {
  getAmazonDefaultRegion,
  getAWSRegionAllowedValues,
} from '../../../global/helpers/get-amazon-region-allowed-values';
import { Debugger } from '../../../utils/Debugger';
import { AMAZON_SNS_APP_NAME, AmazonSNSError } from '../constants';
import { createSNSClient, parseTopicArnToName } from '../helpers/constants';

const options = {
  region: {
    required: false,
    preselected: true,
    type: 'string',
    allowed_values_creatable: true,
    get_default_value: getAmazonDefaultRegion,
    get_allowed_values: getAWSRegionAllowedValues,
  },
} satisfies TQoreOptions;

const AmazonSNSNewTopicTrigger = QoreAppCreator.createLocalizedTrigger({
  app: AMAZON_SNS_APP_NAME,
  action: 'new_topic',
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { access_key_id, secret_access_key } = getQoreContextRequiredValues({
      context,
      connectionFields: ['access_key_id', 'secret_access_key'],
      ErrorClass: AmazonSNSError,
    });

    const region = context?.opts?.region || context?.conn_opts?.region;

    const topicRegion = region || 'us-east-1';
    const client = createSNSClient({ access_key_id, secret_access_key, region: topicRegion });
    const getItems = () => fetchTopics(client, topicRegion);

    await pollCreatedItemsForTrigger({
      trigger_name: 'amazon_sns_new_topic',
      // all pages are read; before, only the first one with up to 100 topics was
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      listVersion: 2,
      previousListLimit: 100,
      uniqueField: 'topic_arn',
      getItems,
      // the attributes take a request for each topic, so they are asked for only for a new one
      update: async (topic) => update(await withTopicAttributes(client, topic)),
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { access_key_id, secret_access_key, region } = getQoreContextRequiredValues({
      context,
      connectionFields: ['access_key_id', 'secret_access_key'],
      optionFields: ['region'],
      ErrorClass: AmazonSNSError,
    });

    const topicRegion = region || 'us-east-1';
    const client = createSNSClient({ access_key_id, secret_access_key, region: topicRegion });
    const [topic] = await fetchTopics(client, topicRegion, 1);

    return topic ? withTopicAttributes(client, topic) : null;
  },
  event_info: {
    desc: 'Amazon SNS New Topic Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        topic_arn: { type: 'string' },
        topic_name: { type: 'string' },
        region: { type: 'string' },
        console_url: { type: 'string' },
        attributes: {
          type: {
            type: 'hash',
            fields: {
              display_name: { type: 'string' },
              owner: { type: 'string' },
              subscriptions_confirmed: { type: 'integer' },
              subscriptions_pending: { type: 'integer' },
              subscriptions_deleted: { type: 'integer' },
              fifo_topic: { type: 'bool' },
              content_based_deduplication: { type: 'bool' },
              kms_master_key_id: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

export default AmazonSNSNewTopicTrigger;

const fetchTopics = async (
  client: SNSClient,
  region: string,
  limit = DEFAULT_TRIGGER_LIST_LIMIT
): Promise<Record<string, any>[]> => {
  try {
    const topics = await listItemsForTrigger(async (next) => {
      const { Topics, NextToken } = await client.send(new ListTopicsCommand({ NextToken: next }));

      return { items: Topics?.filter(({ TopicArn }) => TopicArn), next: NextToken };
    }, limit);

    return topics.map(({ TopicArn }) => ({
      topic_arn: TopicArn!,
      topic_name: parseTopicArnToName(TopicArn!),
      region,
      console_url: `https://console.aws.amazon.com/sns/v3/home?region=${region}#/topic/${TopicArn}`,
    }));
  } catch (error) {
    throw new AmazonSNSError(`Failed to fetch latest topics: ${error.message || error}`);
  }
};

/** Adds the attributes of a topic; they are empty if they cannot be read. */
const withTopicAttributes = async (
  client: SNSClient,
  topic: Record<string, any>
): Promise<Record<string, any>> => {
  let attributes: Record<string, string> = {};

  try {
    const response = await client.send(
      new GetTopicAttributesCommand({ TopicArn: topic.topic_arn })
    );

    attributes = response.Attributes ?? {};
  } catch (error) {
    Debugger.log(`Failed to get attributes for topic ${topic.topic_arn}:`, error);
  }

  return {
    ...topic,
    attributes: {
      display_name: attributes.DisplayName || '',
      owner: attributes.Owner || '',
      subscriptions_confirmed: parseInt(attributes.SubscriptionsConfirmed || '0'),
      subscriptions_pending: parseInt(attributes.SubscriptionsPending || '0'),
      subscriptions_deleted: parseInt(attributes.SubscriptionsDeleted || '0'),
      fifo_topic: attributes.FifoTopic === 'true',
      content_based_deduplication: attributes.ContentBasedDeduplication === 'true',
      kms_master_key_id: attributes.KmsMasterKeyId || '',
    },
  };
};

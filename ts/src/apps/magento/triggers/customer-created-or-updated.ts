import {
  EQoreAppActionCode,
  QoreAppCreator,
  TCustomConnOptions,
  TQoreAppActionFunctionContext,
  TQoreOptions,
} from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import {
  pollCreatedItemsForTrigger,
  pollUpdatedItemsForTrigger,
} from '../../../global/helpers/event-triggers';
import { MAGENTO_APP_NAME } from '../constants';
import { getMagentoRequestAuth, TMagentoRequestAuth } from '../helpers/auth';
import { fetchMagentoData } from '../helpers/constants';
import { EMagentoTriggerCriteria, magentoTriggerCriteria } from './constants';
import { magentoCustomerEventInfo } from './event-info/customer.event-info';

const options = {
  activationCriteria: {
    type: 'string',
    required: true,
    default_value: magentoTriggerCriteria[EMagentoTriggerCriteria.CREATED].value,
    allowed_values: [
      {
        value: 'created',
        desc: 'Created',
      },
      {
        value: 'updated',
        desc: 'Updated',
      },
    ],
  },
} satisfies TQoreOptions;

const triggerName = 'customer-created-or-updated';

const getContextValues = (context?: TQoreAppActionFunctionContext<TCustomConnOptions>) => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);
  const activationCriteria = context?.opts?.activationCriteria;

  if (!activationCriteria) {
    throw new Error(
      `All of the following values are required: activationCriteria to start the magento ${triggerName}`
    );
  }

  return {
    auth,
    url,
    activationCriteria,
  };
};

const magentoCustomerCreatedOrUpdatedTrigger = QoreAppCreator.createLocalizedTrigger({
  app: MAGENTO_APP_NAME,
  action: triggerName,
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { auth, url, activationCriteria } = getContextValues(
      context as TQoreAppActionFunctionContext<TCustomConnOptions>
    );

    const isUpdatedCriteria =
      activationCriteria === magentoTriggerCriteria[EMagentoTriggerCriteria.UPDATED].value;

    const getRecords = isUpdatedCriteria
      ? () => {
          return getLastUpdatedRecords(auth, url);
        }
      : () => {
          return getLastCreatedRecords(auth, url);
        };

    if (isUpdatedCriteria) {
      await pollUpdatedItemsForTrigger({
        trigger_name: triggerName,
        listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
        updatedDateField: 'updated_at',
        uniqueField: 'id',
        getItems: getRecords,
        update,
        should_stop,
      });
    } else {
      await pollCreatedItemsForTrigger({
        trigger_name: triggerName,
        listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
        uniqueField: 'id',
        getItems: getRecords,
        update,
        should_stop,
      });
    }
  },
  get_example_event_data: async (context) => {
    const { auth, url } = getContextValues(
      context as TQoreAppActionFunctionContext<TCustomConnOptions>
    );

    const records = await getLastCreatedRecords(auth, url);

    return records?.length > 0 ? records[0] : null;
  },
  event_info: magentoCustomerEventInfo,
});

const getLastCreatedRecords = async (auth: TMagentoRequestAuth, url: string): Promise<any> => {
  const { data } = await fetchMagentoData({
    auth,
    url,
    path: '/V1/customers/search',
    limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    params: {
      'searchCriteria[sortOrders][0][field]': 'created_at',
      'searchCriteria[sortOrders][0][direction]': 'DESC',
    },
  });

  return data;
};

const getLastUpdatedRecords = async (auth: TMagentoRequestAuth, url: string): Promise<any> => {
  const { data } = await fetchMagentoData({
    auth,
    url,
    path: '/V1/customers/search',
    limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    params: {
      'searchCriteria[sortOrders][0][field]': 'updated_at',
      'searchCriteria[sortOrders][0][direction]': 'DESC',
    },
  });

  return data;
};

export default magentoCustomerCreatedOrUpdatedTrigger;

import {
  EQoreAppActionCode,
  QoreAppCreator,
  TCustomConnOptions,
  TQoreAppActionFunctionContext,
} from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { MAGENTO_APP_NAME } from '../constants';
import { getMagentoRequestAuth, TMagentoRequestAuth } from '../helpers/auth';
import { fetchMagentoData } from '../helpers/constants';
import { magentoShipmentEventInfo } from './event-info/shipment.event-info';

const triggerName = 'shipment-created';

const getContextValues = (context?: TQoreAppActionFunctionContext<TCustomConnOptions>) =>
  getMagentoRequestAuth(context?.conn_opts);

const magentoShipmentCreatedTrigger = QoreAppCreator.createLocalizedTrigger({
  app: MAGENTO_APP_NAME,
  action: triggerName,
  action_code: EQoreAppActionCode.EVENT,
  event_function: async (context, update, should_stop) => {
    const { auth, url } = getContextValues(
      context as TQoreAppActionFunctionContext<TCustomConnOptions>
    );

    await pollCreatedItemsForTrigger({
      trigger_name: triggerName,
      listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
      uniqueField: 'entity_id',
      getItems: () => getLastCreatedRecords(auth, url),
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { auth, url } = getContextValues(
      context as TQoreAppActionFunctionContext<TCustomConnOptions>
    );

    const records = await getLastCreatedRecords(auth, url);

    return records?.length > 0 ? records[0] : null;
  },
  event_info: magentoShipmentEventInfo,
});

const getLastCreatedRecords = async (auth: TMagentoRequestAuth, url: string): Promise<any> => {
  const { data } = await fetchMagentoData({
    auth,
    url,
    path: '/V1/shipments',
    limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    params: {
      'searchCriteria[sortOrders][0][field]': 'created_at',
      'searchCriteria[sortOrders][0][direction]': 'DESC',
    },
  });

  return data;
};

export default magentoShipmentCreatedTrigger;

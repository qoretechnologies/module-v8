import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from '../../magento/helpers/constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoReturnData = {
  entity_id: string;
  increment_id: string;
  order_id: string;
  order_increment_id: string;
  created_at: string;
  customer_name: string;
  status: string;
  items: {
    entity_id: string;
    name: string;
    sku: string;
    qty_requested: number;
    reason: string;
  }[];
};

const mapMagentoReturn = (returnData: TMagentoReturnData): IQoreAllowedValue<string> => ({
  display_name: `Return #${returnData.increment_id} - Order #${returnData.order_increment_id}`,
  value: returnData.entity_id,
  desc:
    `Created: ${returnData.created_at}\n\n` +
    `Customer: ${returnData.customer_name}\n\n` +
    `Status: ${returnData.status}`,
});

export const getMagentoReturnIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const returns = await fetchMagentoAllowedValues<TMagentoReturnData>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoReturn,
    path: '/V1/returns',
  });

  return returns;
};

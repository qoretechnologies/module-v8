import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from '../../magento/helpers/constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoOrderData = {
  entity_id: string;
  increment_id: string;
  customer_email: string;
  customer_firstname: string;
  customer_lastname: string;
  base_currency_code: string;
  base_grand_total: number;
  status: string;
  grand_total: number;
  created_at: string;
  items: {
    name: string;
  }[];
};

const mapMagentoOrder = (order: TMagentoOrderData): IQoreAllowedValue<string> => ({
  display_name:
    `${order.customer_firstname} ${order.customer_lastname} ` +
    `- ${order.base_grand_total} ${order.base_currency_code}`,
  value: order.entity_id.toString(),
  desc:
    `Status: ${order.status}\n\n` +
    `Customer: ${order.customer_email}\n\n` +
    `Total: $${order.grand_total}\n\n` +
    `Items:\n${order.items.map((item) => `  - ${item.name}`).join('\n')}`,
});

export const getMagentoOrderIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const orders = await fetchMagentoAllowedValues<TMagentoOrderData>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoOrder,
    path: '/V1/orders',
  });

  return orders;
};

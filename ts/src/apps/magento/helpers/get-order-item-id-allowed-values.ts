import {
  IQoreAllowedValue,
  QorusRequest,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import {
  buildMagentoAuthHeader,
  formatMagentoAuthError,
  getMagentoRequestAuth,
} from './auth';

type TMagentoOrderItemData = {
  item_id: string;
  order_id: string;
  sku: string;
  name: string;
  price: number;
  qty_ordered: number;
  product_type: string;
};

export const getMagentoOrderItemIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);
  const orderId = context?.opts?.order_id || context?.opts?.entity?.orderId;

  if (!orderId) {
    throw new Error(
      'All of the following values are required: entity.orderId to fetch order item IDs from Magento'
    );
  }

  try {
    const requestPath = `/rest/V1/orders/${orderId}`;
    const authorization = buildMagentoAuthHeader(auth, 'GET', `${url}${requestPath}`);
    const response = await QorusRequest.get<{ data: { items: TMagentoOrderItemData[] } }>(
      {
        path: requestPath,
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
      },
      {
        url,
        endpointId: 'getMagentoOrderItemIdAllowedValues',
      }
    );

    const orderData = response?.data;

    if (!orderData?.items || !Array.isArray(orderData?.items)) {
      throw new Error('Invalid response from Magento API');
    }

    return orderData.items.map((item: TMagentoOrderItemData) => ({
      display_name: `${item.name} (${item.sku})`,
      value: item.item_id.toString(),
      desc:
        `Item ID: ${item.item_id}\n\n` +
        `SKU: ${item.sku}\n\n` +
        `Product Type: ${item.product_type}\n\n` +
        `Price: $${item.price}\n\n` +
        `Quantity Ordered: ${item.qty_ordered}`,
    }));
  } catch (error) {
    throw formatMagentoAuthError(error, auth.mode);
  }
};

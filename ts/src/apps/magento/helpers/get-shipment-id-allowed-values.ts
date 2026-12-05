import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from '../../magento/helpers/constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoShipmentData = {
  entity_id: string;
  increment_id: string;
  order_id: string;
  customer_id: string;
  created_at: string;
  total_qty: number;
  items: {
    name: string;
    qty: number;
    sku: string;
  }[];
  tracks: {
    title: string;
    track_number: string;
    carrier_code: string;
  }[];
};

const mapMagentoShipment = (shipment: TMagentoShipmentData): IQoreAllowedValue<string> => ({
  display_name: `Shipment #${shipment.increment_id}`,
  value: shipment.entity_id.toString(),
  desc:
    `Created: ${shipment.created_at}\n\n` +
    `Total Quantity: ${shipment.total_qty}\n\n` +
    `Items:\n${shipment.items.map((item) => `  - ${item.name} (${item.qty}) [${item.sku}]`).join('\n')}`,
});

export const getMagentoShipmentIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const shipments = await fetchMagentoAllowedValues<TMagentoShipmentData>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoShipment,
    path: '/V1/shipments',
  });

  return shipments;
};

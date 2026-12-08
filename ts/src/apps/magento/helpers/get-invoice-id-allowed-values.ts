import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from '../../magento/helpers/constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoInvoiceData = {
  entity_id: string;
  increment_id: string;
  order_id: string;
  created_at: string;
  grand_total: number;
  state: string;
  items: {
    name: string;
    qty: number;
  }[];
};

const mapMagentoInvoice = (invoice: TMagentoInvoiceData): IQoreAllowedValue<string> => ({
  display_name: `Invoice #${invoice.increment_id}`,
  value: invoice.entity_id.toString(),
  desc:
    `Created: ${invoice.created_at}\n\n` +
    `State: ${invoice.state}\n\n` +
    `Total: $${invoice.grand_total}\n\n` +
    `Items:\n${invoice.items.map((item) => `  - ${item.name} (${item.qty})`).join('\n')}`,
});

export const getMagentoInvoiceIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const invoices = await fetchMagentoAllowedValues<TMagentoInvoiceData>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoInvoice,
    path: '/V1/invoices',
  });

  return invoices;
};

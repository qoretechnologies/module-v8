import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from '../../magento/helpers/constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoTransactionData = {
  transaction_id: string;
  parent_id: string;
  order_id: string;
  payment_id: string;
  txn_id: string;
  parent_txn_id: string;
  txn_type: string;
  is_closed: number;
  created_at: string;
  additional_information: {
    method: string;
    amount: string;
    status: string;
  };
};

const mapMagentoTransaction = (
  transaction: TMagentoTransactionData
): IQoreAllowedValue<string> => ({
  display_name: `Transaction #${transaction.txn_id} - ${transaction.txn_type}`,
  value: transaction.transaction_id,
  desc:
    `Created: ${transaction.created_at}\n\n` +
    `Order ID: ${transaction.order_id}\n\n` +
    `Type: ${transaction.txn_type}\n\n` +
    `Status: ${transaction.additional_information?.status || 'Unknown'}\n\n` +
    `Method: ${transaction.additional_information?.method || 'Unknown'}\n\n` +
    `Amount: ${transaction.additional_information?.amount || 'Unknown'}\n\n` +
    `Is Closed: ${transaction.is_closed ? 'Yes' : 'No'}`,
});

export const getMagentoTransactionIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const transactions = await fetchMagentoAllowedValues<TMagentoTransactionData>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoTransaction,
    path: '/V1/transactions',
  });

  return transactions;
};

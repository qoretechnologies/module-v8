import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { fetchMagentoObjectFieldsAllowedValues } from './constants';
import { getMagentoRequestAuth } from './auth';

const createGetMagentoOrderFieldsAllowedValuesFunction = (
  path: string
): TQoreGetAllowedValuesFunction<TCustomConnOptions, string> => {
  return async (context) => {
    const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

    return await fetchMagentoObjectFieldsAllowedValues({
      path,
      url,
      auth,
    });
  };
};

export const getMagentoOrderFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/orders');

export const getMagentoReturnFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/returns');

export const getMagentoInvoiceFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/invoices');

export const getMagentoShipmentFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/shipments');

export const getMagentoTransactionFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/transactions');

export const getMagentoCustomerFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/customers');

export const getMagentoProductFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/products');

export const getMagentoCartFieldsAllowedValues =
  createGetMagentoOrderFieldsAllowedValuesFunction('/V1/carts');

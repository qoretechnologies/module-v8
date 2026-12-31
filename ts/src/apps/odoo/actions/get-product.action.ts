// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooProductAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError, getOdooRecord } from '../helpers/records';
import { getOdooId, ODOO_PRODUCT_FIELDS, ODOO_PRODUCT_TYPE } from '../helpers/supply-chain';

const options = {
  product_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooProductAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

/** Returns a product, with its quantities on hand, forecast and free to use in all warehouses */
const getProduct = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_product',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.product_id, 'product_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await getOdooRecord(client, 'product.product', id, ODOO_PRODUCT_FIELDS, 'product');
    } catch (error) {
      throw getOdooActionError('get the product', error);
    }
  },
  response_type: ODOO_PRODUCT_TYPE,
});

export default getProduct;

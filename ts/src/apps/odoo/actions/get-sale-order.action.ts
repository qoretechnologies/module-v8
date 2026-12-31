// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooSaleOrderAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError } from '../helpers/records';
import { getOdooId, getOdooSaleOrder, ODOO_SALE_ORDER_TYPE } from '../helpers/supply-chain';

const options = {
  sale_order_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooSaleOrderAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

/** Returns a sales order with its lines and its deliveries */
const getSaleOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_sale_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.sale_order_id, 'sale_order_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await getOdooSaleOrder(client, id);
    } catch (error) {
      throw getOdooActionError('get the sales order', error);
    }
  },
  response_type: ODOO_SALE_ORDER_TYPE,
});

export default getSaleOrder;

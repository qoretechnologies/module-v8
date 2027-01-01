// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooPurchaseOrderAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError } from '../helpers/records';
import { getOdooId, getOdooPurchaseOrder, ODOO_PURCHASE_ORDER_TYPE } from '../helpers/supply-chain';

const options = {
  purchase_order_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooPurchaseOrderAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

/** Returns a purchase order with its lines and its receipts */
const getPurchaseOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_purchase_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.purchase_order_id, 'purchase_order_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await getOdooPurchaseOrder(client, id);
    } catch (error) {
      throw getOdooActionError('get the purchase order', error);
    }
  },
  response_type: ODOO_PURCHASE_ORDER_TYPE,
});

export default getPurchaseOrder;

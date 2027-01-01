// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import { ODOO_APP_NAME, OdooError } from '../constants';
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

/**
 * Confirms a request for quotation as a purchase order, as Odoo's "Confirm order" button does, and returns the
 * order with its lines and receipts
 *
 * @throws OdooError when the order is not a request for quotation
 */
export const confirmOdooPurchaseOrder = async (client: IOdooClient, id: number) => {
  const order = await getOdooPurchaseOrder(client, id);
  if (order.state !== 'draft' && order.state !== 'sent') {
    throw new OdooError(
      `purchase order ${order.name} cannot be confirmed: it is in state "${order.state}", not a request for ` +
        'quotation'
    );
  }
  await client.callMethod('purchase.order', 'button_confirm', id);
  // an order above the company's limit for a second approval is left in state "to approve" for a manager
  return getOdooPurchaseOrder(client, id);
};

const confirmPurchaseOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'confirm_purchase_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.purchase_order_id, 'purchase_order_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await confirmOdooPurchaseOrder(client, id);
    } catch (error) {
      throw getOdooActionError('confirm the purchase order', error);
    }
  },
  response_type: ODOO_PURCHASE_ORDER_TYPE,
});

export default confirmPurchaseOrder;

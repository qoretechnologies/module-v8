// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import {
  getOdooProductAllowedValues,
  getOdooTransferAllowedValues,
} from '../helpers/get-supply-chain-allowed-values';
import {
  getOdooActionError,
  getOdooFieldDefinitions,
  getOdooReferenceId,
} from '../helpers/records';
import {
  getOdooId,
  getOdooQuantity,
  getOdooTransfer,
  ODOO_TRANSFER_TYPE,
  ODOO_TRANSFER_WITH_MOVES_TYPE,
  readOdooTransfers,
} from '../helpers/supply-chain';

const options = {
  transfer_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooTransferAllowedValues,
    allowed_values_creatable: true,
  },
  quantities: {
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          product_id: {
            type: 'integer',
            required: true,
            get_allowed_values: getOdooProductAllowedValues,
            allowed_values_creatable: true,
          },
          quantity: {
            type: 'float',
            required: true,
          },
        },
      },
    },
    required: false,
  },
  backorder: {
    type: 'string',
    required: false,
    default_value: 'create',
    allowed_values: [
      { value: 'create', display_name: 'Create a backorder' },
      { value: 'none', display_name: 'No backorder' },
    ],
  },
} satisfies TQoreOptions;

type TTransfer = Awaited<ReturnType<typeof getOdooTransfer>>;

/** The quantity and picked flag of a stock move, to restore them when the transfer is not validated */
type TMoveState = { id: number; quantity: unknown; picked: unknown };

/**
 * Sets the quantities moved of the listed products of a transfer and marks their moves as picked, and marks the
 * moves of the other products as not picked: Odoo validates only the picked moves (all of them when none is
 * picked), and the others go to the backorder
 *
 * @return the previous quantity and picked flag of each move that was written, to restore them
 *
 * @throws OdooError when a product is not in the transfer, is listed twice, or is in more than one of its moves;
 * nothing is written then
 */
const setOdooMovedQuantities = async (
  client: IOdooClient,
  transfer: TTransfer,
  quantities: Array<{ product_id: number; quantity: number }>
): Promise<TMoveState[]> => {
  const definitions = await getOdooFieldDefinitions(client, 'stock.move');
  if (!('picked' in definitions) || !('quantity' in definitions)) {
    throw new OdooError(
      'the "quantities" option needs Odoo 17 or later; validate the transfer without it, or set the ' +
        'quantities in Odoo'
    );
  }
  // the moves that can still be moved: a cancelled or done move is not validated again
  const openMoves = transfer.moves.filter(
    (move) => move.state !== 'cancel' && move.state !== 'done'
  );
  const updates = new Map<number, Record<string, unknown>>();
  const products = new Set<number>();
  quantities.forEach(({ product_id, quantity }, index) => {
    const productId = getOdooId(product_id, `quantities[${index}].product_id`);
    const value = getOdooQuantity(quantity, `quantities[${index}].quantity`, true);
    if (products.has(productId)) {
      throw new OdooError(
        `product ${productId} is listed more than once in the "quantities" option`
      );
    }
    products.add(productId);
    const moves = openMoves.filter((move) => getOdooReferenceId(move.product_id) === productId);
    if (!moves.length) {
      throw new OdooError(
        `product ${productId} is not in transfer ${transfer.name}, or is already moved`
      );
    }
    if (moves.length > 1) {
      throw new OdooError(
        `product ${productId} is in ${moves.length} stock moves of transfer ${transfer.name}; set its ` +
          'quantities in Odoo'
      );
    }
    updates.set(moves[0].id, { quantity: value, picked: true });
  });
  // a move that is not listed is not moved, even if it was picked in Odoo before
  for (const move of openMoves) {
    if (!updates.has(move.id) && move.picked) {
      updates.set(move.id, { picked: false });
    }
  }
  const previous: TMoveState[] = [];
  for (const [moveId, values] of updates) {
    const move = openMoves.find((item) => item.id === moveId) as TTransfer['moves'][number];
    previous.push({ id: moveId, quantity: move.quantity, picked: move.picked });
    await client.update('stock.move', moveId, values);
  }
  return previous;
};

/**
 * Restores the quantities and picked flags of moves after the transfer could not be validated
 *
 * @return a note for the error: what could not be restored, if anything
 */
const restoreOdooMoves = async (client: IOdooClient, moves: TMoveState[]): Promise<string> => {
  const failed: number[] = [];
  for (const move of moves) {
    try {
      await client.update('stock.move', move.id, {
        quantity: typeof move.quantity === 'number' ? move.quantity : 0,
        picked: move.picked === true,
      });
    } catch {
      failed.push(move.id);
    }
  }
  return failed.length
    ? `; the quantities of stock moves ${failed.join(', ')} could not be restored, check them in Odoo`
    : '';
};

/**
 * Validates a transfer: the stock moves are done, and the stock is updated
 *
 * Without quantities, the products are moved with the quantities that the transfer has (as Odoo's "Validate"
 * button does). With quantities, only the listed products are moved; what was not moved, of these and of the
 * products not listed, goes to a backorder, or is cancelled when no backorder is wanted. When the transfer is not
 * validated, the quantities that were written are restored.
 */
const validateTransfer = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'validate_transfer',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.transfer_id, 'transfer_id');
      const backorder = obj?.backorder ?? 'create';
      if (backorder !== 'create' && backorder !== 'none') {
        throw new OdooError(
          `the "backorder" option must be "create" or "none"; got ${JSON.stringify(backorder)}`
        );
      }
      const client = await createOdooClient(getOdooConnection(context));
      const transfer = await getOdooTransfer(client, id);
      if (transfer.state === 'done' || transfer.state === 'cancel') {
        throw new OdooError(
          `transfer ${transfer.name} is ${transfer.state === 'done' ? 'already done' : 'cancelled'}`
        );
      }
      let current = transfer;
      let written: TMoveState[] = [];
      if (obj?.quantities?.length) {
        if (current.state === 'draft') {
          // validating a draft transfer confirms it and sets the quantity of every move that has none, which
          // would move the products listed with a quantity of zero in full: confirm it first
          await client.callMethod('stock.picking', 'action_confirm', id);
          current = await getOdooTransfer(client, id);
        }
        written = await setOdooMovedQuantities(client, current, obj.quantities);
      }
      try {
        // the context answers the question that Odoo's form asks about a partial transfer
        const result = await client.callMethod('stock.picking', 'button_validate', id, {
          skip_backorder: true,
          ...(backorder === 'none' ? { picking_ids_not_to_backorder: [id] } : {}),
        });
        // Odoo returns a form to open when it asks another question (as about expired lots) rather than
        // validating the transfer; after validating it, it may return a report to show: the state tells
        if (result && typeof result === 'object' && typeof result.res_model === 'string') {
          const [after] = await readOdooTransfers(client, [id]);
          if (after?.state !== 'done') {
            throw new OdooError(
              `Odoo did not validate transfer ${transfer.name}: it asks for a decision in its ` +
                `"${result.name ?? result.res_model}" form (${result.res_model}); validate the transfer in Odoo`
            );
          }
        }
      } catch (error) {
        if (written.length) {
          const note = await restoreOdooMoves(client, written);
          const message = error instanceof Error ? error.message : String(error);
          throw new OdooError(`${message}${note}`);
        }
        throw error;
      }
      const validated = await getOdooTransfer(client, id);
      const backorderIds: number[] = await client
        .searchRead('stock.picking', [['backorder_id', '=', id]], ['id'], { order: 'id' })
        .then((records) => records.map((record: { id: number }) => record.id));
      return { ...validated, backorders: await readOdooTransfers(client, backorderIds) };
    } catch (error) {
      throw getOdooActionError('validate the transfer', error);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      ...ODOO_TRANSFER_WITH_MOVES_TYPE.fields,
      backorders: { type: { type: 'list', element_type: ODOO_TRANSFER_TYPE } },
    },
  },
});

export default validateTransfer;

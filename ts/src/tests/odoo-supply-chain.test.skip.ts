// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Tests the inventory, purchase, sales and product actions, lookups and triggers against a live Odoo server (17 or
 * later) with the Inventory, Purchase and Sales apps; it creates products, partners, orders and transfers there.
 *
 * Run it with the variables of the connection, as for odoo.test.skip.ts:
 *
 *   ODOO_BASE_URL=http://127.0.0.1:8069 ODOO_DATABASE=mydb ODOO_API_KEY=... \
 *     node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config src/jest.config.ts \
 *     --testMatch '**' '/odoo-supply-chain.test.skip.ts' --testPathIgnorePatterns /node_modules/
 *
 * (the two parts of the --testMatch pattern are one argument: '**' followed by the file name)
 */

import { configDotenv } from 'dotenv';
import * as eventTriggers from '../global/helpers/event-triggers';
import {
  ConfirmOdooPurchaseOrder,
  ConfirmOdooSaleOrder,
  CreateOdooProduct,
  CreateOdooPurchaseOrder,
  CreateOdooSaleOrder,
  GetOdooPartner,
  GetOdooProduct,
  GetOdooPurchaseOrder,
  GetOdooSaleOrder,
  GetOdooStockOnHand,
  GetOdooTransfer,
  ListOdooPartnerBankAccounts,
  ListOdooPartners,
  ListOdooProducts,
  ListOdooPurchaseOrders,
  ListOdooSaleOrders,
  ListOdooTransfers,
  UpdateOdooPartner,
  ValidateOdooTransfer,
} from '../apps/odoo/actions';
import { createOdooClient } from '../apps/odoo/client';
import {
  getOdooLocationAllowedValues,
  getOdooProductAllowedValues,
  getOdooPurchaseOrderAllowedValues,
  getOdooReceiptPickingTypeAllowedValues,
  getOdooSaleOrderAllowedValues,
  getOdooTransferAllowedValues,
  getOdooWarehouseAllowedValues,
} from '../apps/odoo/helpers/get-supply-chain-allowed-values';
import { getOdooPartnerAllowedValues } from '../apps/odoo/helpers/get-partner-allowed-values';
import { getOdooConnection } from '../apps/odoo/helpers/constants';
import {
  NewOdooPurchaseOrder,
  NewOdooTransfer,
  UpdatedOdooPartner,
  UpdatedOdooSaleOrder,
} from '../apps/odoo/triggers';

configDotenv({ path: '.env' });

const context = { conn_opts: {} as Record<string, string> };

const variables = {
  subdomain: 'ODOO_SUBDOMAIN',
  base_url: 'ODOO_BASE_URL',
  database: 'ODOO_DATABASE',
  api_key: 'ODOO_API_KEY',
  username: 'ODOO_USERNAME',
  password: 'ODOO_PASSWORD',
};
for (const [option, variable] of Object.entries(variables)) {
  if (process.env[variable]) {
    context.conn_opts[option] = process.env[variable] as string;
  }
}

const run = async (action: any, opts: Record<string, any>): Promise<any> => {
  if (!('api_function' in action)) {
    throw new Error('api_function not found in action');
  }
  return action.api_function(opts, undefined, context);
};

const suffix = `${Date.now()}`;

describe('Odoo inventory, purchase and sales (live)', () => {
  let goodsId: number;
  let otherGoodsId: number;
  let vendorId: number;
  let customerId: number;
  let purchaseOrderId: number;
  let receiptId: number;
  let saleOrderId: number;

  beforeAll(async () => {
    const { subdomain, base_url, api_key, username, password } = context.conn_opts;
    if ((!subdomain && !base_url) || (!api_key && (!username || !password))) {
      throw new Error(
        'Please set ODOO_SUBDOMAIN or ODOO_BASE_URL (with ODOO_DATABASE), and ODOO_API_KEY or ODOO_USERNAME and ODOO_PASSWORD.'
      );
    }
    const client = await createOdooClient(getOdooConnection(context));
    vendorId = await client.create('res.partner', {
      name: `Qore vendor ${suffix}`,
      is_company: true,
    });
    customerId = await client.create('res.partner', {
      name: `Qore customer ${suffix}`,
      is_company: true,
    });
  });

  it('creates goods that track their inventory, and a service', async () => {
    const goods = await run(CreateOdooProduct, {
      name: `Qore widget ${suffix}`,
      default_code: `QW-${suffix}`,
      list_price: 25,
      standard_price: 10,
    });
    expect(goods.id).toBeGreaterThan(0);
    expect(goods.default_code).toBe(`QW-${suffix}`);
    expect(goods.list_price).toBe(25);
    expect(goods.qty_available).toBe(0);
    if ('is_storable' in goods) {
      expect(goods.type).toBe('consu');
      expect(goods.is_storable).toBe(true);
    } else {
      expect(goods.type).toBe('product');
    }
    expect(goods.uom_id).toEqual({ id: expect.any(Number), name: expect.any(String) });
    goodsId = goods.id;

    const other = await run(CreateOdooProduct, {
      name: `Qore gadget ${suffix}`,
      default_code: `QG-${suffix}`,
    });
    otherGoodsId = other.id;

    const service = await run(CreateOdooProduct, {
      name: `Qore service ${suffix}`,
      kind: 'service',
    });
    expect(service.type).toBe('service');
    expect(service.is_storable ?? false).toBe(false);
  });

  it('lists and gets products', async () => {
    const products = await run(ListOdooProducts, { search: suffix, kind: 'goods' });
    expect(products.map((product: any) => product.id).sort()).toEqual(
      [goodsId, otherGoodsId].sort()
    );
    const product = await run(GetOdooProduct, { product_id: goodsId });
    expect(product.name).toBe(`Qore widget ${suffix}`);
    await expect(run(GetOdooProduct, { product_id: 999999999 })).rejects.toThrow(
      'there is no product with ID 999999999 in Odoo'
    );
  });

  it('creates and confirms a purchase order, which creates its receipt', async () => {
    const draft = await run(CreateOdooPurchaseOrder, {
      partner_id: vendorId,
      partner_ref: `VQ-${suffix}`,
      lines: [
        { product_id: goodsId, quantity: 10, price_unit: 7.5 },
        { product_id: otherGoodsId, quantity: 4, price_unit: 2 },
      ],
    });
    expect(draft.state).toBe('draft');
    expect(draft.partner_id).toEqual({ id: vendorId, name: `Qore vendor ${suffix}` });
    expect(draft.lines).toHaveLength(2);
    expect(draft.lines[0]).toMatchObject({ product_qty: 10, price_unit: 7.5, qty_received: 0 });
    expect(draft.lines[0].uom).toEqual({ id: expect.any(Number), name: expect.any(String) });
    expect(draft.receipts).toEqual([]);
    expect(draft.amount_untaxed).toBe(83);
    expect(draft.date_order).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    purchaseOrderId = draft.id;

    const order = await run(ConfirmOdooPurchaseOrder, { purchase_order_id: purchaseOrderId });
    expect(order.state).toBe('purchase');
    expect(order.receipts).toHaveLength(1);
    expect(order.receipts[0]).toMatchObject({ picking_type_code: 'incoming', state: 'assigned' });
    receiptId = order.receipts[0].id;

    await expect(
      run(ConfirmOdooPurchaseOrder, { purchase_order_id: purchaseOrderId })
    ).rejects.toThrow(/cannot be confirmed: it is in state "purchase"/);
  });

  it('lists and gets purchase orders', async () => {
    const orders = await run(ListOdooPurchaseOrders, { partner_id: vendorId, state: 'purchase' });
    expect(orders.map((order: any) => order.id)).toEqual([purchaseOrderId]);
    expect(orders[0]).not.toHaveProperty('lines');
    expect(orders[0].receipt_status).toBe('pending');
    const byReference = await run(ListOdooPurchaseOrders, { reference: `VQ-${suffix}` });
    expect(byReference.map((order: any) => order.id)).toEqual([purchaseOrderId]);
    const order = await run(GetOdooPurchaseOrder, { purchase_order_id: purchaseOrderId });
    expect(order.receipts.map((receipt: any) => receipt.id)).toEqual([receiptId]);
  });

  it('gets and lists the receipt with its moves', async () => {
    const receipt = await run(GetOdooTransfer, { transfer_id: receiptId });
    expect(receipt.purchase_id?.id).toBe(purchaseOrderId);
    expect(receipt.moves).toHaveLength(2);
    expect(receipt.moves[0]).toMatchObject({ product_uom_qty: 10, picked: false });
    expect(receipt.moves[0].uom).toEqual({ id: expect.any(Number), name: expect.any(String) });
    const receipts = await run(ListOdooTransfers, {
      transfer_type: 'incoming',
      partner_id: vendorId,
    });
    expect(receipts.map((transfer: any) => transfer.id)).toEqual([receiptId]);
  });

  it('refuses quantities for a product that is not in the receipt, and changes nothing', async () => {
    await expect(
      run(ValidateOdooTransfer, {
        transfer_id: receiptId,
        quantities: [{ product_id: 999999999, quantity: 1 }],
      })
    ).rejects.toThrow(/product 999999999 is not in transfer/);
    const receipt = await run(GetOdooTransfer, { transfer_id: receiptId });
    expect(receipt.state).toBe('assigned');
    expect(receipt.moves.every((move: any) => !move.picked)).toBe(true);
  });

  it('validates a partial receipt, and creates a backorder for the rest', async () => {
    const result = await run(ValidateOdooTransfer, {
      transfer_id: receiptId,
      quantities: [{ product_id: goodsId, quantity: 6 }],
    });
    expect(result.state).toBe('done');
    expect(result.date_done).toMatch(/Z$/);
    expect(result.backorders).toHaveLength(1);
    const backorder = await run(GetOdooTransfer, { transfer_id: result.backorders[0].id });
    const rest = Object.fromEntries(
      backorder.moves.map((move: any) => [move.product_id.id, move.product_uom_qty])
    );
    // the 4 widgets not received, and all of the gadgets, which were not listed
    expect(rest).toEqual({ [goodsId]: 4, [otherGoodsId]: 4 });

    const stock = await run(GetOdooStockOnHand, { product_id: goodsId });
    expect(stock.reduce((sum: number, quant: any) => sum + quant.quantity, 0)).toBe(6);
    expect(stock[0].location_id).toEqual({ id: expect.any(Number), name: expect.any(String) });

    await expect(run(ValidateOdooTransfer, { transfer_id: receiptId })).rejects.toThrow(
      /is already done/
    );

    // the backorder in full, without a further backorder
    const done = await run(ValidateOdooTransfer, { transfer_id: backorder.id, backorder: 'none' });
    expect(done.state).toBe('done');
    expect(done.backorders).toEqual([]);
    const order = await run(GetOdooPurchaseOrder, { purchase_order_id: purchaseOrderId });
    expect(order.receipt_status).toBe('full');
    expect(order.lines.map((line: any) => line.qty_received)).toEqual([10, 4]);
  });

  it('creates a confirmed sales order with its delivery, and delivers it', async () => {
    const order = await run(CreateOdooSaleOrder, {
      partner_id: customerId,
      client_order_ref: `CPO-${suffix}`,
      lines: [{ product_id: goodsId, quantity: 3, price_unit: 25, discount: 10 }],
      confirm: true,
    });
    expect(order.state).toBe('sale');
    expect(order.lines[0]).toMatchObject({
      product_uom_qty: 3,
      discount: 10,
      price_subtotal: 67.5,
    });
    expect(order.deliveries).toHaveLength(1);
    saleOrderId = order.id;

    const delivery = await run(ValidateOdooTransfer, { transfer_id: order.deliveries[0].id });
    expect(delivery.state).toBe('done');
    const delivered = await run(GetOdooSaleOrder, { sale_order_id: saleOrderId });
    expect(delivered.lines[0].qty_delivered).toBe(3);
    const orders = await run(ListOdooSaleOrders, { reference: `CPO-${suffix}` });
    expect(orders.map((item: any) => item.id)).toEqual([saleOrderId]);
  });

  it('creates a quotation and confirms it', async () => {
    const quotation = await run(CreateOdooSaleOrder, {
      partner_id: customerId,
      lines: [{ product_id: otherGoodsId, quantity: 1 }],
    });
    expect(quotation.state).toBe('draft');
    const order = await run(ConfirmOdooSaleOrder, { sale_order_id: quotation.id });
    expect(order.state).toBe('sale');
  });

  it('lists partners by role', async () => {
    const vendors = await run(ListOdooPartners, {
      role: 'supplier',
      filter: [{ field: 'name', searchType: 'like', value: suffix }],
    });
    expect(vendors.map((partner: any) => partner.id)).toEqual([vendorId]);
    const customers = await run(ListOdooPartners, {
      role: 'customer',
      filter: [{ field: 'name', searchType: 'like', value: suffix }],
    });
    expect(customers.map((partner: any) => partner.id)).toEqual([customerId]);
  });

  it('looks up the records', async () => {
    const values = async (lookup: any) => (await lookup(context)).map((value: any) => value.value);
    expect(await values(getOdooProductAllowedValues)).toEqual(
      expect.arrayContaining([goodsId, otherGoodsId])
    );
    expect(await values(getOdooPartnerAllowedValues)).toEqual(
      expect.arrayContaining([vendorId, customerId])
    );
    expect(await values(getOdooPurchaseOrderAllowedValues)).toContain(purchaseOrderId);
    expect(await values(getOdooSaleOrderAllowedValues)).toContain(saleOrderId);
    expect(await values(getOdooTransferAllowedValues)).toContain(receiptId);
    expect((await values(getOdooLocationAllowedValues)).length).toBeGreaterThan(0);
  });

  it('gives the triggers example events', async () => {
    const example = async (trigger: any, opts: Record<string, any>) =>
      trigger.get_example_event_data({ ...context, opts });
    expect((await example(NewOdooPurchaseOrder, { partner_id: vendorId }))?.id).toBe(
      purchaseOrderId
    );
    expect(
      await example(NewOdooTransfer, { transfer_type: 'outgoing', partner_id: customerId })
    ).toMatchObject({
      picking_type_code: 'outgoing',
    });
    const changed = await example(UpdatedOdooSaleOrder, { partner_id: customerId });
    expect(changed.write_date).toMatch(/Z$/);
    expect(changed).not.toHaveProperty('picking_ids');
  });

  it('supports incremental partner sync: watermark filter, update_partner, include_archived, bank accounts, and updated_partner trigger', async () => {
    const client = await createOdooClient(getOdooConnection(context));
    // Derive watermark from customerId (created in beforeAll, untouched by this test)
    const [customerBefore] = await run(ListOdooPartners, {
      filter: [{ field: 'id', searchType: '=', value: customerId }],
      fields: ['id', 'write_date'],
    });
    const watermark = customerBefore.write_date;

    await run(UpdateOdooPartner, {
      partner_id: vendorId,
      business_info: { ref: `SYNC-${suffix}` },
    });

    const changed = await run(ListOdooPartners, {
      filter: [
        { field: 'id', searchType: 'in', value: [vendorId, customerId] },
        { field: 'write_date', searchType: '>', value: watermark },
      ],
      fields: ['id', 'ref', 'write_date'],
    });
    const changedIds = changed.map((p: any) => p.id);
    expect(changedIds).toContain(vendorId);
    expect(changedIds).not.toContain(customerId);

    // Archive vendor and verify include_archived controls visibility
    await run(UpdateOdooPartner, { partner_id: vendorId, active: false });
    try {
      const hidden = await run(ListOdooPartners, {
        filter: [{ field: 'id', searchType: '=', value: vendorId }],
      });
      expect(hidden).toEqual([]);

      const revealed = await run(ListOdooPartners, {
        filter: [{ field: 'id', searchType: '=', value: vendorId }],
        include_archived: true,
      });
      expect(revealed).toHaveLength(1);
      expect(revealed[0].active).toBe(false);
    } finally {
      await run(UpdateOdooPartner, { partner_id: vendorId, active: true });
    }

    // Exercise UpdatedOdooPartner.event_function live on a real update deterministically (no sleeps):
    // wait for the baseline poll callback, update customerId (untouched since beforeAll so its
    // write_date is strictly newer than the baseline), then release the incremental poll and
    // track poll count separately from should_stop (which delayOrCancel calls every 50 ms).
    const triggerEvents: any[] = [];
    let stopTrigger = false;
    let incrementalPolls = 0;
    let resolveBaseline!: () => void;
    let rejectBaseline!: (err: unknown) => void;
    const baselineReady = new Promise<void>((resolve, reject) => {
      resolveBaseline = resolve;
      rejectBaseline = reject;
    });
    let releaseFirstPoll!: () => void;
    const readyToPoll = new Promise<void>((resolve) => {
      releaseFirstPoll = resolve;
    });

    const origPollUpdated = eventTriggers.pollUpdatedItemsForTrigger;
    const pollSpy = jest
      .spyOn(eventTriggers, 'pollUpdatedItemsForTrigger')
      .mockImplementation((opts) =>
        origPollUpdated({
          ...opts,
          getItems: async (cursor) => {
            if (cursor === undefined) {
              try {
                const items = await opts.getItems(cursor);
                resolveBaseline();
                return items;
              } catch (err) {
                rejectBaseline(err);
                throw err;
              }
            }
            if (incrementalPolls === 0) {
              await readyToPoll;
            }
            incrementalPolls += 1;
            return opts.getItems(cursor);
          },
        })
      );

    try {
      const triggerRun = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: { include_archived: true } },
        (event: any) => {
          if (event.id === customerId) {
            triggerEvents.push(event);
            stopTrigger = true;
          }
        },
        () => stopTrigger || incrementalPolls >= 5
      );

      let testError: unknown;
      try {
        await Promise.race([
          baselineReady,
          triggerRun.then(() => {
            throw new Error('UpdatedOdooPartner exited before completing its baseline poll');
          }),
        ]);
        const updatedCustomer = await run(UpdateOdooPartner, {
          partner_id: customerId,
          business_info: { ref: `TRIGGER-${suffix}` },
        });
        expect(updatedCustomer.write_date > customerBefore.write_date).toBe(true);
      } catch (err) {
        testError = err;
        stopTrigger = true;
      } finally {
        releaseFirstPoll();
      }

      if (testError) {
        await triggerRun.catch(() => {});
        throw testError;
      }
      await triggerRun;
    } finally {
      pollSpy.mockRestore();
    }

    expect(triggerEvents).toHaveLength(1);
    expect(triggerEvents[0]).toMatchObject({ id: customerId, ref: `TRIGGER-${suffix}` });

    const examplePartner = await UpdatedOdooPartner.get_example_event_data!({
      ...context,
      opts: { include_archived: true },
    } as any);
    expect(examplePartner?.write_date).toMatch(/Z$/);

    // Create a bank account on res.partner.bank so shape assertions run on real data
    const bankAccNumber = `DE8937040044${suffix.slice(-10)}`;
    await client.create('res.partner.bank', {
      partner_id: vendorId,
      acc_number: bankAccNumber,
    });

    const banks = await run(ListOdooPartnerBankAccounts, { partner_id: vendorId });
    expect(banks.length).toBeGreaterThan(0);
    for (const account of banks) {
      expect(account).toMatchObject({
        id: expect.any(Number),
        acc_number: expect.any(String),
        partner_id: { id: vendorId, name: expect.any(String) },
      });
      expect(account).toHaveProperty('bank_country_id');
      expect(account).toHaveProperty('bank_bic');
    }
    const partnerWithBanks = await run(GetOdooPartner, {
      partner_id: vendorId,
      include_bank_accounts: true,
    });
    expect(partnerWithBanks.bank_accounts.length).toBeGreaterThan(0);
  });
});

describe('Odoo warehouse and company routing (live)', () => {
  it('routes sales and purchase orders to explicit warehouses and validates invalid/inaccessible selections', async () => {
    const { subdomain, base_url, api_key, username, password } = context.conn_opts;
    if ((!subdomain && !base_url) || (!api_key && (!username || !password))) {
      throw new Error(
        'Please set ODOO_SUBDOMAIN or ODOO_BASE_URL (with ODOO_DATABASE), and ODOO_API_KEY or ODOO_USERNAME and ODOO_PASSWORD.'
      );
    }

    const client = await createOdooClient(getOdooConnection(context));
    const allowedWarehouses = await getOdooWarehouseAllowedValues(context);
    expect(allowedWarehouses.length).toBeGreaterThan(0);
    const allowedReceiptTypes = await getOdooReceiptPickingTypeAllowedValues(context);
    expect(allowedReceiptTypes.length).toBeGreaterThan(0);

    const whRecords = await client.searchRead<{
      id: number;
      name: string;
      code: string;
      company_id: [number, string];
      out_type_id: [number, string];
      in_type_id: [number, string];
    }>('stock.warehouse', [], ['id', 'name', 'code', 'company_id', 'out_type_id', 'in_type_id'], {
      order: 'code, name, id',
    });
    expect(whRecords.length).toBeGreaterThan(0);

    const [partner] = await client.searchRead<{ id: number; name: string }>(
      'res.partner',
      [],
      ['id', 'name'],
      { limit: 1, order: 'id asc' }
    );
    expect(partner?.id).toBeGreaterThan(0);

    const [product] = await client.searchRead<{ id: number; name: string }>(
      'product.product',
      [['type', '!=', 'service']],
      ['id', 'name'],
      { limit: 1, order: 'id asc' }
    );
    expect(product?.id).toBeGreaterThan(0);

    const targets = whRecords.length >= 2 ? [whRecords[0], whRecords[1]] : [whRecords[0]];
    const createdSaleOrderIds: number[] = [];
    const createdPurchaseOrderIds: number[] = [];

    try {
      // Sales orders: explicit selection of each warehouse (first by ID, second by short code)
      for (let i = 0; i < targets.length; i++) {
        const wh = targets[i];
        const so = await run(CreateOdooSaleOrder, {
          partner_id: partner.id,
          company_id: wh.company_id[0],
          warehouse_id: i === 0 ? wh.id : wh.code,
          origin: `WH-SO-${wh.code}-${suffix}`,
          lines: [{ product_id: product.id, quantity: 1 }],
          confirm: true,
        });
        createdSaleOrderIds.push(so.id);
        expect(so.warehouse_id).toEqual({ id: wh.id, name: wh.name });
        expect(so.company_id).toEqual({ id: wh.company_id[0], name: wh.company_id[1] });
        expect(so.deliveries.length).toBeGreaterThan(0);
        expect(so.deliveries[0].picking_type_id.id).toBe(wh.out_type_id[0]);

        const fetched = await run(GetOdooSaleOrder, { sale_order_id: so.id });
        expect(fetched.warehouse_id).toEqual({ id: wh.id, name: wh.name });
      }

      // Sales order with omitted warehouse_id preserves Odoo's default
      const defaultSo = await run(CreateOdooSaleOrder, {
        partner_id: partner.id,
        origin: `WH-SO-DEFAULT-${suffix}`,
        lines: [{ product_id: product.id, quantity: 1 }],
      });
      createdSaleOrderIds.push(defaultSo.id);
      expect(defaultSo.warehouse_id?.id).toBeGreaterThan(0);

      // Purchase orders: explicit selection of each warehouse (first by warehouse_id code, second by picking_type_id)
      for (let i = 0; i < targets.length; i++) {
        const wh = targets[i];
        const po = await run(CreateOdooPurchaseOrder, {
          partner_id: partner.id,
          company_id: wh.company_id[0],
          ...(i === 0 ? { warehouse_id: wh.code } : { picking_type_id: wh.in_type_id[0] }),
          origin: `WH-PO-${wh.code}-${suffix}`,
          lines: [{ product_id: product.id, quantity: 2, price_unit: 5 }],
          confirm: true,
        });
        createdPurchaseOrderIds.push(po.id);
        expect(po.company_id).toEqual({ id: wh.company_id[0], name: wh.company_id[1] });
        expect(po.picking_type_id?.id).toBe(wh.in_type_id[0]);
        expect(po.receipts.length).toBeGreaterThan(0);
        expect(po.receipts[0].picking_type_id.id).toBe(wh.in_type_id[0]);

        const fetched = await run(GetOdooPurchaseOrder, { purchase_order_id: po.id });
        expect(fetched.picking_type_id?.id).toBe(wh.in_type_id[0]);
      }

      // Purchase order with omitted warehouse_id/picking_type_id preserves Odoo's default
      const defaultPo = await run(CreateOdooPurchaseOrder, {
        partner_id: partner.id,
        origin: `WH-PO-DEFAULT-${suffix}`,
        lines: [{ product_id: product.id, quantity: 1, price_unit: 5 }],
      });
      createdPurchaseOrderIds.push(defaultPo.id);
      expect(defaultPo.picking_type_id?.id).toBeGreaterThan(0);

      // Negative: invalid or inaccessible warehouse, picking type, and company give clear errors naming the option
      await expect(
        run(CreateOdooSaleOrder, {
          partner_id: partner.id,
          warehouse_id: 999999,
          lines: [{ product_id: product.id, quantity: 1 }],
        })
      ).rejects.toThrow(/the "warehouse_id" option/);

      await expect(
        run(CreateOdooSaleOrder, {
          partner_id: partner.id,
          warehouse_id: `NONEXISTENT-${suffix}`,
          lines: [{ product_id: product.id, quantity: 1 }],
        })
      ).rejects.toThrow(/the "warehouse_id" option/);

      await expect(
        run(CreateOdooSaleOrder, {
          partner_id: partner.id,
          company_id: 999999,
          lines: [{ product_id: product.id, quantity: 1 }],
        })
      ).rejects.toThrow(/the "company_id" option/);

      await expect(
        run(CreateOdooPurchaseOrder, {
          partner_id: partner.id,
          picking_type_id: 999999,
          lines: [{ product_id: product.id, quantity: 1 }],
        })
      ).rejects.toThrow(/the "picking_type_id" option/);
    } finally {
      // Best-effort cancel of test orders so the live environment stays clean
      if (createdSaleOrderIds.length) {
        await client
          .callMethod('sale.order', '_action_cancel', createdSaleOrderIds)
          .catch(() => {});
      }
      if (createdPurchaseOrderIds.length) {
        await client
          .callMethod('purchase.order', 'button_cancel', createdPurchaseOrderIds)
          .catch(() => {});
      }
    }
  });
});

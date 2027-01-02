import { withWebhookFind } from '../../../global/helpers/webhook-find';
import { findPayPalWebhook } from './constants';
import disputeTrigger from './dispute.trigger';
import invoiceTrigger from './invoice.trigger';
import orderTrigger from './order.trigger';
import subscriptionTrigger from './subscription.trigger';

export const PayPalSubscriptionTrigger = withWebhookFind(subscriptionTrigger, findPayPalWebhook);
export const PayPalInvoiceTrigger = withWebhookFind(invoiceTrigger, findPayPalWebhook);
export const PayPalDisputeTrigger = withWebhookFind(disputeTrigger, findPayPalWebhook);
export const PayPalOrderTrigger = withWebhookFind(orderTrigger, findPayPalWebhook);

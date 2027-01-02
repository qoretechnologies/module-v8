/**
 * Returns the only entry of a service's list of webhooks that has exactly this address; nothing if there is none, or
 * more than one.
 *
 * For the function webhook_find of a trigger, which the module calls after a registration without an answer, to delete
 * a webhook that the service has all the same. The address is new for each registration: no other webhook has it.
 */
export const getOnlyWebhookWithUrl = <Webhook extends object>(
  webhooks: readonly Webhook[] | null | undefined,
  url: string,
  field: keyof Webhook
): Webhook | undefined => {
  const found = (webhooks || []).filter((webhook) => webhook[field] === url);

  return found.length === 1 ? found[0] : undefined;
};

/** Adds the function webhook_find to a trigger; the types of the toolkit do not have it */
export const withWebhookFind = <Trigger extends object, Find>(trigger: Trigger, find: Find) => ({
  ...trigger,
  webhook_find: find,
});

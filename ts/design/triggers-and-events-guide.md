Copyright 2026 Qore Technologies, s.r.o.

# Triggers and Events Guide

This guide covers implementing polling and webhook triggers for app integrations. Triggers
are event sources that fire when something happens in a third-party service (new message,
new record, webhook event, etc.).

See also:
- [ts-integration-architecture.md](ts-integration-architecture.md) — high-level overview
- [standard-app-development-guide.md](standard-app-development-guide.md) — client and action patterns
- [ts-integration-checklist.md](ts-integration-checklist.md) — verification checklist

---

## Overview

Two trigger types:

| Type | How it works | Use when |
|------|-------------|----------|
| **Polling** | Periodically fetches data and detects new/updated items | No webhook API available |
| **Webhook** | Receives HTTP callbacks from the service | Service supports webhooks |

Both types use `QoreAppCreator.createLocalizedTrigger()` and require `event_info` and
`get_example_event_data`.

**Key infrastructure:**
- `src/global/helpers/event-triggers.ts` — `pollCreatedItemsForTrigger`, `pollUpdatedItemsForTrigger`, `delayOrCancel`
- `src/global/constants.ts` — `DEFAULT_TRIGGER_POLLING_INTERVAL` (10 min), `DEFAULT_TRIGGER_POLL_ITEM_LIMIT` (50)

---

## Polling Triggers

Polling triggers periodically fetch data from the API and detect new items by comparing
against previously seen items using a unique field for deduplication.

Both helpers first take the items that are already there as their position. If that first poll fails, it is
tried again after the usual interval: nothing is delivered before the trigger knows which items were there already.
An item that is created while the first polls fail is part of that position and is not delivered.
This works only when the app's `getItems` raises its error: a `getItems` that answers an empty list when its request
fails makes the trigger take an empty position, and its next poll reports the old items as new.

### Using pollCreatedItemsForTrigger

The standard helper for polling new items:

```typescript
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';

const NewItem = QoreAppCreator.createLocalizedTrigger({
  app: APP_NAME,
  action: 'new_item',
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_info: { desc: 'Fires when a new item is created', type: ItemEventType },

  event_function: async (context, update, should_stop) => {
    const { token } = getQoreContextRequiredValues({ ... });

    await pollCreatedItemsForTrigger<ItemType>({
      trigger_name: 'new_item',
      uniqueField: 'id',           // Deduplication key
      getItems: async () => {
        return await client.fetchPaginated({ token, path: 'items', itemsPath: 'data' });
      },
      update,
      should_stop,
    });
  },

  get_example_event_data: async (context) => {
    // Fetch real data for example
    const { token } = getQoreContextRequiredValues({ ... });
    const items = await client.fetchPaginated({ token, path: 'items', maxResults: 1 });
    return items[0] || null;
  },
});
```

**Parameters:**
- `trigger_name` — identifier for logging
- `uniqueField` — key field for deduplication (e.g., `'id'`, `'message_id'`)
- `getItems` — async function returning latest items
- `update` — callback to fire for each new item
- `should_stop` — function that returns `true` when trigger should stop
- `orderKey` — optional; what the items are delivered in the order of
- `createdDateField` — optional; the field with the item's creation time, see [Single Polls](#single-polls)
- `keyVersion` — optional; raise it when `uniqueField` changes, so that stored keys are not compared with
  the new ones
- `updateLastPollTime` — optional; receives the time from which on `getItems` has to look

If the first poll fails, it is tried again after the usual interval: nothing is delivered before the trigger
knows which items were there already.

See: `src/global/helpers/event-triggers.ts` for the full implementation.

### Using pollUpdatedItemsForTrigger

For detecting updated (not just new) items:

```typescript
await pollUpdatedItemsForTrigger<ItemType>({
  trigger_name: 'item_updated',
  uniqueField: 'id',
  updatedDateField: 'updated_at',    // Field containing last modified timestamp
  getItems: async () => { ... },
  update,
  should_stop,
});
```

This tracks the last seen update timestamp per item and fires when it changes.

### Single Polls

A host can also run an event function for one poll instead of keeping it running. The checkpoint then has a
`poll` member with `max_events` and, if the host knows it, `since`, the time at which the trigger was set up.
Both helpers handle it, so a trigger that uses one of them needs no code of its own. A host runs only the
triggers that are listed in `src/ActionsCatalogue/single-poll-triggers.ts`, so **add the trigger there** once the
points below hold for it; without that it can only be kept running.

In a single poll:

- `getItems` runs once, what is new is delivered (at most `max_events` items), and the function returns
  without waiting.
- The position is stored once. `more` tells the host that something new was left, so that it can poll again
  at once.
- Every error is thrown. If items were delivered before it, their position is stored first.
- The first poll delivers only items that were created (or, in `pollUpdatedItemsForTrigger`, edited) at or
  after `since`.

For a trigger with `pollCreatedItemsForTrigger`, three things make single polls complete:

- **State `createdDateField` if the item has a creation time.** Without it the first poll delivers nothing.
  It also keeps an old item from being reported when it is listed for the first time, for example because the
  API lists only a period and the item moves into it. Leave it out if the event is something other than the
  creation, such as the start of a meeting.
- **Read all pages.** `getItems` can ask `getTriggerPoll()` whether it runs in a single poll. Keep the number
  of pages of a trigger that keeps running as it is: it would report everything on the added pages as new.
- **Use the time from `updateLastPollTime` for a time window.** Hours can pass between two single polls, so a
  fixed window such as "the last hour" misses items.

See `src/apps/zoom/helpers/list-for-trigger.ts` for an example. `PollHost` in `src/tests/utils/poll-host.ts`
runs a trigger for single polls in a test.

### delayOrCancel

For custom polling loops, use `delayOrCancel` instead of `setTimeout`:

```typescript
import { delayOrCancel } from '../../../global/helpers/event-triggers';

// Waits up to 10 minutes or until should_stop returns true
await delayOrCancel(DEFAULT_TRIGGER_POLLING_INTERVAL, should_stop);
```

This enables cancellable waits — the trigger stops promptly when requested rather than
waiting for the full interval.

### Polling Reference

- `src/apps/dropbox/triggers/new-file.trigger.ts` — polling with `fetchWithCursor`
- `src/apps/slack/triggers/new-message.trigger.ts` — polling with cursor pagination

---

## Webhook Triggers

Webhook triggers register a URL with the third-party service and receive HTTP callbacks.

### Structure

```typescript
const NewEvent = QoreAppCreator.createLocalizedTrigger({
  app: APP_NAME,
  action: 'new_event',
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_info: { desc: 'Fires on new event', type: EventType },

  webhook_method: 'POST',

  webhook_register: async (context, url) => {
    const { token } = getQoreContextRequiredValues({ ... });

    const response = await client.post('webhooks', {
      url,
      events: ['event.created'],
    }, { token });

    return { id: response.id };  // Registration info for deregistration
  },

  webhook_deregister: async (context, _url, regInfo) => {
    const { token } = getQoreContextRequiredValues({ ... });
    const webhookId = regInfo.id;

    if (!webhookId) {
      throw new AppError('Webhook ID required for deregistration');
    }

    await client.delete(`webhooks/${webhookId}`, { token });
  },

  get_example_event_data: async (context) => {
    // Return sample webhook payload
    return {
      event_type: 'event.created',
      timestamp: new Date().toISOString(),
      data: { /* sample data */ },
    };
  },
});
```

### When a Registration Fails

If `webhook_register` throws, the module removes the address that it gave the function and raises the error. It does not
call `webhook_deregister`, as there is no registration info. A service that has accepted the request all the same, for
example if only its answer was lost, keeps an entry for an address that no longer exists; the trigger gets no events
from it. If the trigger is stopped while `webhook_register` still runs, `webhook_deregister` is called as soon as it
has returned.

### When the Connection Is Updated

If the host updates the connection of a trigger that is started, the module calls `webhook_register` with the new
connection and another address first, and then `webhook_deregister` for the former address, with the former connection;
if that fails, it calls it once more with the new connection. An event that the service sends to only one of the two
addresses during this change can be lost, and one that it sends to both can be given twice. If the registration fails,
the trigger keeps its connection and its webhook, and the host gets the error of `webhook_register`; a service that
refuses a second webhook for an account ends here. Nothing is registered if only the tokens of a renewed OAuth2 login
have changed.

Starts and updates of a trigger run one after the other, so a `webhook_register` that takes long delays an update.

If a service keeps only one webhook for an account, so that a new one replaces it, give the trigger
`webhook_single: true`. The module then calls `webhook_deregister` before `webhook_register`: events between the two
calls are lost, and if `webhook_register` fails, the trigger is stopped and the host gets the error. The type of
`QoreAppCreator.createLocalizedTrigger()` does not have the attribute, so it is added to its result; see
`src/apps/messenger360/triggers/new-message.trigger.ts`.

### webhook_auth Types

```typescript
import { EQoreAppActionWebhookAuthType } from '@qoretechnologies/ts-toolkit';

// No authentication required (service signs/verifies webhooks)
webhook_auth: EQoreAppActionWebhookAuthType.AUTH_NONE,

// Require authentication (webhook endpoint is protected)
webhook_auth: EQoreAppActionWebhookAuthType.AUTH_REQUIRE_AUTH,
webhook_perms: { /* permission configuration */ },
```

### Webhook Reference

- `src/apps/survey-monkey/triggers/new-response.trigger.ts` — webhook with client for register/deregister
- `src/apps/survey-monkey/triggers/` — multiple webhook triggers using the client correctly

---

## event_info

Every trigger must define `event_info` with a description and type schema:

```typescript
event_info: {
  desc: 'Fires when a new survey response is completed',
  type: {
    type: 'hash',
    fields: {
      id: { type: 'string', display_name: 'ID', short_desc: 'Response ID' },
      survey_id: { type: 'string', display_name: 'Survey ID', short_desc: 'Survey identifier' },
      status: { type: 'string', display_name: 'Status', short_desc: 'Response status' },
      created_at: { type: 'string', display_name: 'Created At', short_desc: 'Timestamp' },
    },
  },
},
```

The `type.fields` define the schema of data the trigger produces. This schema is used by
the UI to show what data is available for downstream actions.

---

## get_example_event_data

**Required for all triggers.** Returns a sample of the data the trigger produces.

### Requirements

1. **Must be async** — even if returning static data
2. **Fields must exactly match `event_info.type.fields`** — no extra fields, no missing fields
3. **Should try real API data first** — fallback to static sample if API call fails
4. **Return `null` if no data available** — don't throw

### Pattern

```typescript
get_example_event_data: async (context) => {
  const { token } = getQoreContextRequiredValues({ ... });

  try {
    // Try to fetch real data
    const items = await client.fetchPaginated({
      token,
      path: 'items',
      maxResults: 1,
    });

    if (items.length === 0) return null;

    // Return only the fields declared in event_info
    return {
      id: items[0].id,
      survey_id: items[0].survey_id,
      status: items[0].status,
      created_at: items[0].created_at,
    };
  } catch {
    // Static fallback
    return {
      id: 'example-id',
      survey_id: 'example-survey',
      status: 'completed',
      created_at: new Date().toISOString(),
    };
  }
},
```

### Field Alignment Verification

In tests, verify that `get_example_event_data` returns data matching `event_info`:

```typescript
it('Should return example data matching event_info schema', async () => {
  const exampleData = await trigger.get_example_event_data(baseContext);
  const eventInfoFields = Object.keys(trigger.event_info.type.fields);
  const exampleFields = Object.keys(exampleData);

  // All declared fields should be present
  const missingFields = eventInfoFields.filter((f) => !exampleFields.includes(f));
  expect(missingFields).toEqual([]);

  // No extra undeclared fields
  const extraFields = exampleFields.filter((f) => !eventInfoFields.includes(f));
  expect(extraFields).toEqual([]);
});
```

---

## Trigger Options

Triggers can have options just like actions:

```typescript
const options = {
  channel_id: {
    type: 'string',
    required: true,
    get_allowed_values: getChannelAllowedValues,
  },
} satisfies TQoreOptions;
```

Options with dynamic allowed values follow the same patterns as actions.

---

## Trigger Locales

```typescript
triggers: {
  new_response: {
    displayName: () => 'New Survey Response',
    shortDesc: () => 'Fires when a new survey response is submitted',
    longDesc: () => 'Triggers when a respondent completes a survey response',
    event_info: {
      desc: () => 'Survey response event data',
    },
    options: {
      survey_id: {
        displayName: () => 'Survey',
        shortDesc: () => 'Select the survey to monitor',
        longDesc: () => 'Choose which survey should trigger events on new responses',
      },
    },
  },
},
```

---

## Common Pitfalls

1. **`event_info` fields don't match `get_example_event_data`** — extra or missing fields
   cause runtime errors; always verify alignment
2. **Missing `get_example_event_data`** — required for all triggers, even webhooks
3. **Polling without `uniqueField`** — causes duplicate event firing
4. **Using `setTimeout` instead of `delayOrCancel`** — trigger won't stop promptly
5. **Webhook register not returning registration info** — needed for deregistration
6. **Not handling webhook deregistration errors** — the service may have already removed
   the webhook
7. **Returning data with extra fields** from `get_example_event_data` — strip to only the
   fields declared in `event_info.type.fields`

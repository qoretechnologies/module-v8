Copyright 2026 Qore Technologies, s.r.o.

# Record-based App Development Guide

This guide covers adding record-based CRUD (table/row) operations to an app. Record-based
support enables generic search, create, update, and delete operations across multiple entity
types ("tables") — users select a table and work with its records through a unified interface.

See also:
- [ts-integration-architecture.md](ts-integration-architecture.md) — high-level overview
- [standard-app-development-guide.md](standard-app-development-guide.md) — unified client pattern
- [ts-integration-checklist.md](ts-integration-checklist.md) — verification checklist

---

## Overview

Record-based apps expose multi-entity CRUD through the `TQoreRecordBasedApp` interface.
The app's `index.ts` satisfies both `TQoreAppWithActions` and `TQoreRecordBasedApp`.

This pattern is additive — it goes on top of standard or swagger-based apps. An app can
have custom actions AND record-based support.

**Reference:** `src/apps/freshdesk/helpers/record-based/`

---

## File Structure

```
src/apps/<app-name>/
├── index.ts                          # satisfies TQoreRecordBasedApp & TQoreAppWithActions
├── helpers/
│   └── record-based/
│       ├── index.ts                  # Exports all record-based functions
│       ├── constants.ts              # Table names, shared types
│       ├── get-table-list.ts
│       ├── get-record-type.ts
│       ├── get-expressions.ts
│       ├── get-search-options.ts
│       ├── search-records.ts
│       ├── create-records.ts
│       ├── update-records.ts
│       └── delete-records.ts
```

---

## Required Exports

The `index.ts` must provide these record-based properties:

```typescript
export default (locale: Locales) =>
  ({
    // ... standard app config (name, actions, rest, etc.)

    // Record-based required exports:
    get_table_list: getTableList,
    expressions: getExpressions(locale),
    get_record_type: getRecordType,
    search_records: searchRecords,
    search_options: getSearchOptions(locale),
    create_records: createRecords,
    update_records: updateRecords,
    delete_records: deleteRecords,

    // Optional:
    upsert_records: upsertRecords,
    upsert_options: getUpsertOptions(locale),
  }) satisfies TQoreRecordBasedApp & TQoreAppWithActions;
```

---

## get_table_list

Returns the list of available table names (entity types).

**Type:** `TQoreGetTableListFunction`

```typescript
const getTableList: TQoreGetTableListFunction = async (context) => {
  // Static list example:
  return ['tickets', 'contacts', 'companies', 'agents'];

  // Dynamic list example (API call):
  const { token } = getQoreContextRequiredValues({ ... });
  const tables = await client.get('tables', { token });
  return tables.map(t => t.name);
};
```

**Table name encoding:** When tables need composite identifiers (e.g., workspace + project),
encode them as a delimited string: `'workspaceName|projectName'`.

See: `src/apps/freshdesk/helpers/record-based/get-table-list.ts`

---

## get_record_type

Returns the schema (field definitions) for a given table.

**Type:** `TQoreGetRecordTypeFunction`

**CRITICAL SERIALIZATION RULE:** The returned `TQoreTypeObject` must contain **NO function
references**. All values must be resolved inline — `allowed_values` must be arrays of objects,
not function references. `get_allowed_values`, `get_element_allowed_values`, and other function
references are NOT allowed in record types.

This is because record types are serialized across the Qore/V8 boundary, and functions cannot
be serialized.

```typescript
const getRecordType: TQoreGetRecordTypeFunction = async (tableName, context) => {
  const { token } = getQoreContextRequiredValues({ ... });

  // CORRECT: allowed_values resolved inline as data
  const statuses = await fetchStatusValues(token);

  return {
    type: 'hash',
    fields: {
      id: { type: 'string', display_name: 'ID', short_desc: 'Record ID' },
      name: { type: 'string', display_name: 'Name', short_desc: 'Record name' },
      status: {
        type: 'string',
        display_name: 'Status',
        short_desc: 'Record status',
        allowed_values: statuses,  // CORRECT: resolved data, not a function
      },
    },
  };
};

// WRONG — this will fail at serialization:
// get_allowed_values: fetchStatusValues,  // Function reference — NOT ALLOWED
```

See: `src/apps/freshdesk/helpers/record-based/get-record-type.ts`

**Stripping function references:** Use `stripRecordTypeFunctions()` from
`src/global/helpers/strip-record-type-functions.ts` if you need to clean a type object
that may contain function references.

---

## expressions

Defines the search operators available for filtering records. Expressions are localized
using `mapExpressionsToApp()`.

An app with `search_records` and without `expressions` gets no condition in `search_records`: its tables have the
generic expressions of DataProvider, and the module applies a search's condition itself to each page that the app
gives, with DataProvider's own evaluation. A field that a page doesn't have has no value there. An update or a
deletion through a table is never given a condition that the app has not said it takes. The module also applies the
`limit` of such a search after the condition, so a limit counts only the records that the condition takes. An app
with `search_options` must have expressions of its own: the registration refuses `search_options` without them.

```typescript
const EXPRESSIONS = {
  equals: {
    role: 'value',
    args: [{ type: 'string' }],
  },
  not_equals: {
    role: 'value',
    args: [{ type: 'string' }],
  },
  contains: {
    role: 'value',
    args: [{ type: 'string' }],
  },
  greater_than: {
    role: 'value',
    args: [{ type: 'string' }],
  },
  less_than: {
    role: 'value',
    args: [{ type: 'string' }],
  },
};

const getExpressions = (locale: Locales) =>
  mapExpressionsToApp(APP_NAME, EXPRESSIONS, locale);
```

**Locale requirement:** Each expression needs locale entries at:
```typescript
expressions: {
  equals: {
    displayName: () => 'Equals',
    shortDesc: () => 'Value equals the specified value',
    longDesc: () => 'Filters records where the field value exactly matches',
    args: [
      { displayName: () => 'Value', shortDesc: () => 'Value to compare', longDesc: () => '' },
    ],
  },
  // ...
},
```

See: `src/global/helpers/index.ts` for `mapExpressionsToApp` implementation.

---

## search_records

Searches records in a table and returns an iterator function (`TQoreSearchRecordsIterator`) that yields pages or blocks
in **column format**.

**Type:** `TQoreSearchRecordsFunction`

```typescript
const searchRecords: TQoreSearchRecordsFunction = async (
  context,
  whereCondition,
  searchOptions
) => {
  const { token } = getQoreContextRequiredValues({ ... });
  const tableName = searchOptions?.table;
  const limit = (searchOptions?.limit as number | undefined) ?? Infinity;

  let nextPage: string | undefined;

  const readBlock = createBlockReader(MyAppError, limit, async (wanted) => {
    const res = await client.get(`/${tableName}`, {
      token,
      params: { ...buildQuery(whereCondition), cursor: nextPage, limit: Math.min(wanted, MAX_PAGE_SIZE) },
    });
    nextPage = res.next_cursor;
    return { records: res.items, hasMore: !!nextPage };
  });

  const getRecords: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    const block = await readBlock(blockSize);
    return block && mapObjectToColumnFormat(block);
  };

  return getRecords;
};
```

**Column format:** Instead of `[{ id: 1, name: 'a' }, { id: 2, name: 'b' }]`, return:
```typescript
{ id: [1, 2], name: ['a', 'b'] }
```

Use `mapObjectToColumnFormat()` from `src/global/helpers/index.ts`.

### Pages and Blocks

Qore's `AbstractDataProviderBulkRecordInterface` treats a block with fewer records than the requested `block_size`
(1000 by default) as the final block of a search. Because most external APIs return smaller pages (for example 100
records per HTTP request), `TypeScriptBulkRecordInterface` collects pages from `get_records(ctx, block_size)` until
one of the following stops it:

1. **The block is full** (or the caller's `limit` is reached). If an app returns more records than requested in a
   single page, the interface buffers the remainder for the next block so no record is lost or duplicated.
2. **The app signals the end of the search** by returning `null`, `undefined`, `{}`, or a hash whose first column is an
   empty array (`{ id: [] }`).
3. **A short page repeats unchanged** (same columns and values as the immediately preceding short page). This protects
   simple single-page apps that always return their sole short page from looping forever; full pages are not compared.
   The repeated page is dropped, and a warning naming the app, the action, the table and the number of records of the
   dropped page (never a record value) is written with the provider's logger, also when the search runs in the process
   server.

The interface does not pass an offset to `get_records`, so it cannot tell a real second page that happens to equal the
one before it from a repeat: **pages that can legitimately repeat need a distinguishing column** (such as an id or a row
number), **or must fill the block**. Otherwise the second page is dropped as a repeat.

A tenant's search (`TenantActionRunner`) ends differently, both a search of a tenant's connection and a tenant's record
action (`search` and `search-single`): its records are read in the tenant's call, in pages of 1000, until `get_records`
gives an empty answer (`null`, `undefined`, `{}` or an empty first column). A short page does not end it, and no page is
dropped, also not one that equals the page before it. An app that never gives an empty answer is ended with an error by
the tenant's limits: `TS-TENANT-LIMIT` for its number of records or its memory, or `TS-TENANT-TIMEOUT` for the time limit
of the call. Each page counts as it arrives: all its records count for the limit of records, also those that a condition
of the module takes none of, and its memory counts together with the most that joining the pages can make of them (a
value for each record in every column of any page). The records that a record action gives out count for the memory
limit again, as each of them has all the names of the columns. An app that a tenant can use must therefore give an
empty answer, or `null`, after its last record.

Rules for app authors:

- **Always return `null` (or `{}` / empty column) once all records have been returned**, including in single-page apps
  that fetch all records up front. Do not rely on returning a short page to stop the caller, and never restart from the
  first page on a subsequent `get_records` call (an app that restarts after multiple pages will keep repeating until a
  caller limit or timeout stops it).
- **Prefer `createBlockReader` / `createListBlockReader`** from `src/global/helpers/record-blocks.ts` for shipped apps.
  When an app fills blocks itself and tracks `hasMore`, the confirming `get_records` call after a final short block
  returns `null` immediately in memory with zero extra HTTP requests.
- **Respect `limit` and propagate errors**: throw on page errors rather than returning a partial block or `null`. If an
  error or cancellation occurs while `TypeScriptBulkRecordInterface` is collecting a block, the error is propagated, the
  unreturned partial block is discarded, and every further call on the search raises the same error without calling the
  app again.
- **Time limits**: each `get_records` call gets the app's call time limit (`io_timeout_secs` or the module default).
  When `TypeScriptBulkRecordInterface` makes multiple calls to assemble one block from short pages, each call has its
  own limit and thread cancellation is checked between calls.

### Applying Where Conditions

Parse the `whereCondition` to build API-specific filters. The where condition is a tree of
expressions that need to be translated to the API's query language.

See: `src/apps/freshdesk/helpers/record-based/search-records.ts` for an implementation.

---

## search_options

Defines additional options for the search operation (pagination, sorting, etc.).
Localized using `mapCrudOptionsToApp()`.

```typescript
const SEARCH_OPTIONS: TQoreCrudOptions = {
  limit: {
    type: 'int',
    default_value: 100,
  },
  order_by: {
    type: 'string',
    allowed_values: [
      { value: 'created_at', display_name: 'Created At' },
      { value: 'updated_at', display_name: 'Updated At' },
    ],
  },
};

const getSearchOptions = (locale: Locales) =>
  mapCrudOptionsToApp(APP_NAME, SEARCH_OPTIONS, 'searchOptions', locale);
```

**Note:** Unlike `get_record_type`, search options CAN contain function references
(`get_allowed_values`, etc.) because they are not serialized the same way.

See: `src/global/helpers/index.ts` for `mapCrudOptionsToApp` implementation.

---

## create_records

Creates records from column-format input.

**Type:** `TQoreCreateRecordsFunction`

```typescript
const createRecords: TQoreCreateRecordsFunction = async (tableName, context, records) => {
  const { token } = getQoreContextRequiredValues({ ... });

  // Convert from column format to row objects
  const rows = mapColumnFormatToObject(records);

  // Create each record
  const created = [];
  for (const row of rows) {
    const result = await client.post(`/${tableName}`, row, { token });
    created.push(result);
  }

  // Return in column format
  return mapObjectToColumnFormat(created);
};
```

Use `mapColumnFormatToObject()` from `src/global/helpers/index.ts` to convert input.

### When only a part of the records is created

The result is joined to the given records by position. Each list that the function returns must have one value for
each given record, in the order of the records; with a list of another length, the call ends with
`CREATE-RECORD-ERROR`.

If the service refuses some records, or a later request fails after an earlier one created records, throw an error;
do not return the created records only. Give the error two properties that say what is known:

- `created`: a list of `{ record, id }`; `record` is the place of the record in the given ones, from 1 (leave it out if
  the service does not say which record the ID belongs to), and `id` is the ID as a string or an integer
- `not_created`: a list of the places of the records that were certainly not created: the service refused them, or they
  were not sent

If a request was sent and its result is not known, for example after a time limit, its records may exist. Put them into
neither list, and say in the message that they may exist and must be looked up first. Never advise the caller to create
such records again.

`RecordCreation` in `src/global/helpers/record-creation.ts` does this: tell it for each record that was sent whether it
was created (with its ID), refused (with the service's reason) or not confirmed; `finish()` gives the IDs in the order
of the records, or throws the app's error with both lists and a text that names the first failure and each group of
records. A record of which nothing is told was not sent if something failed before it; without a failure, it may exist.
`afterwards(reason)` takes a failure after a record was created, such as reading it back: the app then sends no more
records.

Decide between refused and not confirmed by the status of the answer, not by the form of its text: a service also
gives a server error in its own error form. A status below 500 other than 408 refuses the request; after a server
error, a status of 408 or no answer, its records may exist. A client library's error can lose the status (the
toolkit's `QorusRequest` does for an answer with a JSON body), so send a request that creates records with `sendWrite()`
in `src/global/helpers/send-write.ts`: it gives the status and the body of any answer, and throws
`UnconfirmedRequestError` when the service did not confirm the request. A service that gives a server error with the
status 200, as monday.com does with its code `INTERNAL_SERVER_ERROR`, needs a list of such codes, also for the error of
a single record. Read what the result needs before the first record is sent, such as the fields of the table: a failure
after the records were created must not hide what became of them; use `afterwards()` for what can only come after.

An error can also be raised while the request is made, for example by a value that has no JSON form; its records were
not sent and do not exist. Make the request in the function that you give to `startWrite()`, and give the error that
you catch to `sendFailed()`: it tells a record that was not sent from one that may exist. The function must not be an
`async` function. If a library makes the body after it has returned its promise, call `JSON.stringify()` with the body
in this function first.

```typescript
try {
  answer = await startWrite(() => sendWrite(url, { method: 'POST', body: JSON.stringify(record) }));
} catch (error) {
  creation.sendFailed(place, error);
  break;
}
```

The caller gets them in the args of the error. They are given only if every value is of these types, with at most
100,000 records in both lists together and IDs of up to 1,000 characters; any other property is left out. Nothing else
is checked: a place beyond the last record, or a record in both lists, reaches the caller as the app gave it.

---

## update_records

Updates existing records.

**Type:** `TQoreUpdateRecordsFunction`

```typescript
const updateRecords: TQoreUpdateRecordsFunction = async (
  tableName,
  context,
  whereCondition,
  updateData
) => {
  const { token } = getQoreContextRequiredValues({ ... });

  // Find records matching the where condition
  const matchingRecords = await findMatchingRecords(tableName, whereCondition, token);

  // Update each record
  const updated = [];
  for (const record of matchingRecords) {
    const rows = mapColumnFormatToObject(updateData);
    const result = await client.put(`/${tableName}/${record.id}`, rows[0], { token });
    updated.push(result);
  }

  return mapObjectToColumnFormat(updated);
};
```

---

## delete_records

Deletes records matching a where condition.

**Type:** `TQoreDeleteRecordsFunction`

```typescript
const deleteRecords: TQoreDeleteRecordsFunction = async (
  tableName,
  context,
  whereCondition
) => {
  const { token } = getQoreContextRequiredValues({ ... });

  // Find records to delete
  const matchingRecords = await findMatchingRecords(tableName, whereCondition, token);

  let deletedCount = 0;
  for (const record of matchingRecords) {
    await client.delete(`/${tableName}/${record.id}`, { token });
    deletedCount++;
  }

  return deletedCount;
};
```

---

## Hybrid Pattern (Swagger + Record-based)

Apps like Freshdesk and Trello combine swagger-based actions with record-based CRUD.
The `index.ts` has both swagger configuration and record-based exports:

```typescript
export default (locale: Locales) =>
  ({
    // Swagger config
    swagger: 'schemas/app.swagger.json',
    actions: [
      ...mapActionsToApp(APP_NAME, SWAGGER_ACTIONS, locale),
      ...mapTriggersToApp(APP_NAME, TRIGGERS, locale),
    ],

    // Record-based exports
    get_table_list: getTableList,
    expressions: getExpressions(locale),
    get_record_type: getRecordType,
    search_records: searchRecords,
    search_options: getSearchOptions(locale),
    create_records: createRecords,
    update_records: updateRecords,
    delete_records: deleteRecords,

    rest: { /* ... */ },
  }) satisfies TQoreRecordBasedApp & TQoreAppWithActions;
```

---

## Column Format Data Model

The Qore record-based system uses **column format** for data exchange:

### Row format (standard):
```typescript
[
  { id: 1, name: 'Alice', email: 'alice@example.com' },
  { id: 2, name: 'Bob', email: 'bob@example.com' },
]
```

### Column format (Qore record-based):
```typescript
{
  id: [1, 2],
  name: ['Alice', 'Bob'],
  email: ['alice@example.com', 'bob@example.com'],
}
```

**Conversion utilities:**
- `mapObjectToColumnFormat(rows)` — row format → column format (for returning data)
- `mapColumnFormatToObject(columns)` — column format → row format (for receiving data)

Both are exported from `src/global/helpers/index.ts`.

---

## Localization for Record-based

### Expression Locales

```typescript
// In locale file:
expressions: {
  equals: {
    displayName: () => 'Equals',
    shortDesc: () => 'Exact match',
    longDesc: () => 'Filters where field value equals the specified value',
    args: [
      { displayName: () => 'Value', shortDesc: () => 'Value to match', longDesc: () => '' },
    ],
  },
},
```

### CRUD Option Locales

```typescript
searchOptions: {
  limit: {
    displayName: () => 'Limit',
    shortDesc: () => 'Maximum records to return',
    longDesc: () => 'Set the maximum number of records returned',
  },
},
createOptions: { /* ... */ },
upsertOptions: { /* ... */ },
```

---

## Common Pitfalls

1. **Function references in `get_record_type`** — the most common and critical error; all
   values must be resolved inline data, no `get_allowed_values` functions
2. **Not converting to column format** — `search_records` must return column format,
   `create_records` receives column format
3. **Missing expression locales** — `mapExpressionsToApp()` requires locale entries for
   every expression
4. **Missing CRUD option locales** — `mapCrudOptionsToApp()` requires locale entries
5. **Not handling empty where conditions** — `search_records` may receive `undefined`
   where condition (return all records)
6. **Forgetting `satisfies TQoreRecordBasedApp`** — the type assertion ensures all required
   exports are present
7. **Not verifying with `qdp`** — run `qdp ts-actions{}/<appname>` and check that `"tables"`
   appears in the output

import { TQoreUpsertRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapColumnFormatToObject } from '../../../../global/helpers';
import { HubspotError } from '../../constants';
import { sendHubspotBatches } from './batch-requests';
import { getHubspotCustomObjectNameToIdMap } from './constants';

type THubspotUpsertResult = { new?: boolean; id: string; properties?: Record<string, any> };
type TUpsertKind = 'inserted' | 'updated' | 'verified';

/** HubSpot documents "new" for each result; without it, the record was written and nobody knows how */
const getKind = (result: THubspotUpsertResult): TUpsertKind =>
  typeof result.new !== 'boolean' ? 'verified' : result.new ? 'inserted' : 'updated';

/** The service may change the case of a value, for example of an email address */
const getKey = (value: unknown) => String(value).trim().toLowerCase();

/** Two records are the same only if their values are exactly the same; one without a value is a record of its own */
const getIdentifiers = (values: unknown[]) =>
  values.map((value) =>
    value === undefined || value === null || value === '' ? Symbol() : String(value)
  );

/**
 * Returns what became of each record of a batch
 *
 * HubSpot documents no order of its results: if they have the property that identifies a record, its value tells which
 * record a result belongs to. Without it, the results are taken in the order of the records, or in that of the
 * different values if there is one result for each of these: records with the same value then have the same result.
 */
const getUpsertKinds = (
  values: unknown[],
  results: THubspotUpsertResult[],
  idProperty: string
): TUpsertKind[] => {
  const kinds = results.map(getKind);
  if (new Set(kinds).size < 2) {
    return values.map(() => kinds[0]);
  }
  if (results.some(({ properties }) => !properties?.[idProperty])) {
    if (results.length === values.length) {
      return kinds;
    }
    const identifiers = getIdentifiers(values);
    const different = [...new Set(identifiers)];

    return identifiers.map((identifier) =>
      results.length === different.length ? kinds[different.indexOf(identifier)] : 'verified'
    );
  }
  const kindByKey = new Map<string, TUpsertKind>();
  results.forEach(({ properties }, i) => {
    const key = getKey(properties?.[idProperty]);
    // two different results for one value do not say which record they belong to
    kindByKey.set(key, (kindByKey.get(key) ?? kinds[i]) === kinds[i] ? kinds[i] : 'verified');
  });

  // a value that HubSpot has changed names no record: the record was written and nobody knows how
  return values.map((value) => kindByKey.get(getKey(value)) ?? 'verified');
};

export const upsertHubspotRecords: TQoreUpsertRecordsFunction = async (context, records, opts) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: HubspotError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new HubspotError('Table name is required');
  }

  const idProperty = opts?.idProperty as string | undefined;

  if (!idProperty) {
    throw new HubspotError(
      'idProperty is required for upsert operations. Specify which property uniquely identifies records (e.g., "email", "id", or a custom unique property)'
    );
  }

  try {
    const tableNameToObjectIdMap = await getHubspotCustomObjectNameToIdMap(token);
    const objectId = tableNameToObjectIdMap[tableName] || tableName;

    const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
    const values = recordsArray.map((record) => record[idProperty]);

    const batches = await sendHubspotBatches<THubspotUpsertResult>({
      token,
      path: `/crm/v3/objects/${objectId}/batch/upsert`,
      table: tableName,
      action: 'written',
      inputs: recordsArray.map((record) => ({
        idProperty,
        id: String(record[idProperty]),
        properties: record,
      })),
      isResult: ({ id }) => !!id,
      identifiers: { property: idProperty, keys: getIdentifiers(values) },
    });

    return batches.flatMap(({ start, size, results }) =>
      getUpsertKinds(values.slice(start, start + size), results, idProperty)
    );
  } catch (error) {
    if (error instanceof HubspotError) {
      throw error;
    }
    throw new HubspotError(
      `Failed to upsert records in table ${tableName}: ${error.message || error}`
    );
  }
};

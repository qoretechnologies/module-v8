import {
  EQoreRecordBasedAppErrorCodes,
  TQoreCreateRecordsFunction,
} from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { ZOHOCRM_DUPLICATE_ERROR_CODE, ZohoCrmError } from '../../constants';
import { zohoCrmApiClient } from '../constants';
import { extractZohoCrmErrorMessage, getEntryText } from '../extract-error';
import {
  getZohoCrmRefusalEntries,
  isZohoCrmRefusedEntry,
  isZohoCrmRequestRefusal,
  isZohoCrmStatus,
  TZohoCrmEntry,
} from './answer-entries';

/** The greatest number of records in one request */
const BATCH_SIZE = 100;

type TRecordDetails = {
  id: string;
  Modified_Time?: string;
  Created_Time?: string;
};

type TCreateRecordResponse = {
  data?: TZohoCrmEntry[];
};

/**
 * Creates records in batches of 100
 *
 * Zoho CRM gives an entry for each record of a request, in the order of the records; a refused record has the status
 * "error", also inside an answer with a success status.  The first batch with a record that was not created ends the
 * call with an error that says what became of each record (see RecordCreation); no other batch is sent.  The error has
 * the code for duplicate records if Zoho CRM refused a record as a duplicate.
 */
export const createZohoCrmRecords: TQoreCreateRecordsFunction = async (context, records, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: ZohoCrmError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new ZohoCrmError('Table name is required');
  }

  const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
  if (!recordsArray.length) {
    throw new ZohoCrmError(`No record was created in table ${tableName}`);
  }

  const creation = new RecordCreation(tableName, recordsArray.length);
  const details: TRecordDetails[] = [];
  let isDuplicate = false;

  for (let start = 0; start < recordsArray.length && !creation.failed; start += BATCH_SIZE) {
    const batch = recordsArray.slice(start, start + BATCH_SIZE);

    let entries: TZohoCrmEntry[] | undefined;
    try {
      const response = await zohoCrmApiClient<TCreateRecordResponse>({
        path: tableName,
        method: 'POST',
        token,
        url,
        body: { data: batch },
      });
      entries = response?.data;
    } catch (batchError) {
      entries = getZohoCrmRefusalEntries(batchError, batch.length);
      if (!entries) {
        const reason = extractZohoCrmErrorMessage(batchError);
        const isRefused = isZohoCrmRequestRefusal(batchError);
        batch.forEach((_, i) =>
          isRefused
            ? creation.refused(start + i + 1, reason)
            : creation.notConfirmed(start + i + 1, reason)
        );
        break;
      }
    }

    if (!Array.isArray(entries) || entries.length !== batch.length) {
      // the entries cannot be joined to the records
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, 'the answer does not have a result for each record')
      );
      break;
    }

    entries.forEach((entry, i) => {
      const record = start + i + 1;
      const id = entry?.details?.id;
      if (isZohoCrmStatus(entry, 'success') && (typeof id === 'string' || typeof id === 'number')) {
        creation.created(record, id);
        details[record - 1] = entry.details;
      } else if (isZohoCrmRefusedEntry(entry)) {
        isDuplicate ||= entry.code === ZOHOCRM_DUPLICATE_ERROR_CODE;
        creation.refused(record, getEntryText(entry) ?? 'refused');
      } else if (isZohoCrmStatus(entry, 'error')) {
        creation.notConfirmed(record, getEntryText(entry) ?? 'an error of Zoho CRM');
      } else {
        creation.notConfirmed(record, 'the answer does not give the ID of the record');
      }
    });
  }

  creation.finish(
    ZohoCrmError,
    isDuplicate ? EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD : undefined
  );

  return mapObjectToColumnFormat(details);
};

/**
 * BambooHR Create Records
 *
 * Creates new employees in BambooHR.
 * Employees are created sequentially as BambooHR has no bulk create endpoint.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { bambooHRClient } from '../../client';
import { BambooHRError } from '../../constants';
import { IBambooHRConnectionOptions, IBambooHREmployee } from '../../types';
import {
  transformBambooHRResponseToOutput,
  transformInputToBambooHRFormat,
} from '../dynamic-types';
import { getAllFieldsString, getBambooHRFields } from '../get-fields';
import {
  BambooHRRecordError,
  buildNormalizedToAliasMap,
  denormalizeRecordKeys,
  EMPLOYEES_TABLE,
} from './constants';

/**
 * Create new employees in BambooHR.
 * Accepts records in column format and returns created records in column format.
 */
export const createBambooHRRecords: TQoreCreateRecordsFunction = async (ctx, records, opts) => {
  const { token, company_domain } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'company_domain'],
    ErrorClass: BambooHRError,
  });

  const tableName = opts?.table;

  if (tableName !== EMPLOYEES_TABLE) {
    throw new BambooHRRecordError(
      `Unknown table: "${tableName}". Only "${EMPLOYEES_TABLE}" is supported.`
    );
  }

  const connectionOptions: IBambooHRConnectionOptions = { token, company_domain };

  // Convert column format to array of records
  const recordsArray = mapColumnFormatToObject(records);
  const createdRecords: Record<string, unknown>[] = [];

  // Build reverse mapping: normalized names (first_name) → original aliases (firstName)
  const allFields = await getBambooHRFields(connectionOptions);
  const normalizedToAlias = buildNormalizedToAliasMap(allFields);

  const creation = new RecordCreation(EMPLOYEES_TABLE, recordsArray.length);
  for (const [index, record] of recordsArray.entries()) {
    const place = index + 1;
    let body: string;
    try {
      const apiData = transformInputToBambooHRFormat(
        denormalizeRecordKeys(record, normalizedToAlias)
      );
      body = JSON.stringify(apiData);
    } catch (error) {
      creation.refused(place, error instanceof Error ? error.message : String(error));
      break;
    }
    let answer;
    try {
      answer = await bambooHRClient.postEmployee(body, {
        token,
        connectionOptions: { company_domain },
      });
    } catch (error) {
      creation.notConfirmed(place, error instanceof Error ? error.message : String(error));
      break;
    }
    const { response, text } = answer;
    if (!response.ok) {
      const reason = text || `HTTP ${response.status}`;
      if (response.status >= 400 && response.status < 500) {
        creation.refused(place, reason);
      } else {
        creation.notConfirmed(place, reason);
      }
      break;
    }
    const location = response.headers.get('location')?.split(/[?#]/, 1)[0];
    const employeeId = location && /(?:^|\/)employees\/(\d{1,1000})\/?$/.exec(location)?.[1];
    if (!employeeId) {
      creation.notConfirmed(place, 'the Location header does not give the employee ID');
      break;
    }
    creation.created(place, employeeId);
    try {
      const fields = await getAllFieldsString(connectionOptions);
      const employee = await bambooHRClient.get<IBambooHREmployee>(`employees/${employeeId}`, {
        token,
        connectionOptions: { company_domain },
        params: { fields },
      });
      if (String(employee?.id) !== employeeId) {
        throw new BambooHRRecordError('the answer does not identify the created employee');
      }
      createdRecords.push(await transformBambooHRResponseToOutput(connectionOptions, employee));
    } catch (error) {
      creation.afterwards(
        `reading the created employee back failed: ${error instanceof Error ? error.message : error}`
      );
      break;
    }
  }
  creation.finish(BambooHRRecordError);

  return mapObjectToColumnFormat(createdRecords);
};

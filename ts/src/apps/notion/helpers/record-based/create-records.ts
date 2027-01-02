import { isHTTPResponseError, PageObjectResponse } from '@notionhq/client';
import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  delay,
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import {
  isUsableCreatedId,
  RecordCreation,
  startWrite,
} from '../../../../global/helpers/record-creation';
import { NotionError } from '../../constants';
import {
  createNotionClient,
  getNotionDataSourceByTitle,
  mapNotionPropertiesToSimpleObject,
  NotionFieldMapping,
} from '../constants';

/** The number of records that are created at the same time */
const BATCH_SIZE = 3;

/**
 * Creates records, three at the same time
 *
 * Notion creates each record with a request of its own.  The first group of three with a record that was not created
 * ends the call with an error that says what became of each record (see RecordCreation); no other group is sent.  A
 * record is refused if Notion answered with an error status below 500 other than 408; after a server error, a time
 * limit (also the status 408) or an error without an answer it may exist.
 */
export const createNotionRecords: TQoreCreateRecordsFunction = async (context, records, opts) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: NotionError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new NotionError('Table name is required');
  }

  let dataSource: Awaited<ReturnType<typeof getNotionDataSourceByTitle>>;
  let formattedRecords: CreatePageProperties[];
  try {
    dataSource = await getNotionDataSourceByTitle({ token, titleQuery: tableName });
    formattedRecords = mapColumnFormatToObject<Record<string, any>>(records).map((row) =>
      formatNotionRowProperties({
        properties: dataSource.properties,
        rowData: row,
      })
    );
  } catch (error) {
    if (error instanceof NotionError) {
      throw error;
    }
    throw new NotionError(
      `Failed to create records in table ${tableName}: ${error.message || error}`
    );
  }

  if (!formattedRecords.length) {
    throw new NotionError(`No record was created in table ${tableName}`);
  }

  const notion = createNotionClient(token);
  const creation = new RecordCreation(tableName, formattedRecords.length);
  const rows: Record<string, unknown>[] = [];

  for (let start = 0; start < formattedRecords.length && !creation.failed; start += BATCH_SIZE) {
    if (start) {
      // Notion takes about three requests a second
      await delay(1000);
    }
    const batch = formattedRecords.slice(start, start + BATCH_SIZE);
    const outcomes = await Promise.allSettled(
      batch.map((properties) =>
        startWrite(() => {
          // the library makes the body after it has returned its promise
          JSON.stringify(properties);
          return notion.pages.create({
            parent: {
              type: 'data_source_id',
              data_source_id: dataSource.id,
            },
            properties,
          });
        })
      )
    );

    outcomes.forEach((outcome, i) => {
      const record = start + i + 1;
      if (outcome.status === 'rejected') {
        const error = outcome.reason;
        const reason = error instanceof Error ? error.message : String(error);
        // a status below 500 other than 408 refuses the record
        if (
          isHTTPResponseError(error) &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408
        ) {
          creation.refused(record, reason);
        } else {
          creation.sendFailed(record, error);
        }
        return;
      }
      const page = outcome.value as PageObjectResponse;
      if (typeof page?.id !== 'string' || !isUsableCreatedId(page.id)) {
        creation.notConfirmed(record, 'the answer does not give the ID of the record');
        return;
      }
      creation.created(record, page.id);
      try {
        rows[record - 1] = mapNotionPropertiesToSimpleObject(
          {
            ...page.properties,
            id: { type: 'id', id: page.id },
            created_time: { type: 'date', date: { start: page.created_time } },
            last_edited_time: { type: 'date', date: { start: page.last_edited_time } },
          },
          'name'
        );
      } catch (error) {
        creation.afterwards(
          `formatting the created record failed: ${error instanceof Error ? error.message : error}`
        );
      }
    });
  }

  let columnData: Record<string, any[]> | undefined;
  if (!creation.failed) {
    try {
      columnData = mapObjectToColumnFormat(rows);
    } catch (error) {
      creation.afterwards(
        `formatting the created records failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(NotionError);

  return columnData!;
};

type CreatePageProperties = Record<string, any>;

export const formatNotionRowProperties = (options: {
  properties: Record<string, any>;
  rowData: Record<string, any>;
}) => {
  const { properties, rowData } = options;
  // without a prototype, every name makes a field, also "__proto__"
  const propertiesFormatted: Record<string, any> = Object.create(null);

  Object.keys(rowData).forEach((key) => {
    if (rowData[key]) {
      const fieldType: string = properties[key].type;
      propertiesFormatted[key] = NotionFieldMapping[fieldType].buildNotionType(rowData[key]);
    }
  });
  return { ...propertiesFormatted };
};

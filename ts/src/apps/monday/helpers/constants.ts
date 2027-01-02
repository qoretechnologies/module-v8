import { RecordCreation } from '../../../global/helpers/record-creation';
import { MondayError } from '../constants';
import { callMondayAPI } from './client';
import { getMondayBoardFields } from './get-board-fields';

export { callMondayAPI, fetchAllMondayPages, type TMondayApiDynamicOptions } from './client';

type TBatchCreateItem = {
  board_id: string;
  group_id?: string;
  item_name: string;
  column_values?: Record<string, any>;
};

type TRecordResponse = {
  id: string;
  name?: string;
  created_at: string;
  updated_at: string;
  column_values?: {
    id: string;
    text: string;
    value: string;
    type: string;
    column: {
      title: string;
      settings?: {
        labels?: {
          id: string;
          label: string;
        }[];
      };
    };
  }[];
};

type TMondayError = {
  message?: string;
  path?: string[];
  extensions?: {
    error_data?: { column_id?: string; column_name?: string };
  };
};

type TBatchCreateResponse = {
  data?: {
    [key: string]: TRecordResponse | null;
  } | null;
  errors?: TMondayError[] | null;
  /** the older form of an error of a whole request */
  error_message?: string;
};

/** The text of monday.com's errors, with the column that an error names */
const getMondayErrorText = (errors: TMondayError[]): string =>
  errors
    .map((error) => {
      const column = error?.extensions?.error_data?.column_name;
      return [
        error?.message,
        column ? `(Column: ${column} - ${error.extensions!.error_data!.column_id})` : '',
      ]
        .filter(Boolean)
        .join(' ');
    })
    .filter(Boolean)
    .join('; ') || 'refused';

/** monday.com's answer in the error of a request, whose text is the answer */
const parseMondayAnswer = (error: any): TBatchCreateResponse | undefined => {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!message.startsWith('{')) {
    return undefined;
  }
  try {
    return JSON.parse(message);
  } catch {
    return undefined;
  }
};

/**
 * Creates items, 20 with one request, and gives them in the order of the items
 *
 * Each item of a request is a field of its own (createItem<n>): monday.com gives the created item there, or null and
 * an error with the field in its path, if it refused the item.  An answer without data, of monday.com's error form,
 * refuses the whole request; after any other error the items may exist.  The first request with an item that was not
 * created ends the call with an error that says what became of each item (see RecordCreation); no other request is
 * sent.
 *
 * @param table the name of the board, for the text of the error
 */
export const batchCreateMondayItems = async (
  items: TBatchCreateItem[],
  token: string,
  groupId: string | undefined,
  table: string
): Promise<TRecordResponse[]> => {
  const BATCH_SIZE = 20;
  const creation = new RecordCreation(table, items.length);
  const results: TRecordResponse[] = [];

  for (let i = 0; i < items.length && !creation.failed; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);

    const mutationParts: string[] = [];
    const variableDefinitions: string[] = [];
    const variables: Record<string, any> = {};

    batch.forEach((item, index) => {
      const alias = `createItem${i + index}`;
      const boardVar = `$boardId${i + index}`;
      const groupVar = `$groupId${i + index}`;
      const nameVar = `$itemName${i + index}`;
      const columnValuesVar = `$columnValues${i + index}`;

      variableDefinitions.push(`${boardVar}: ID!`);
      variableDefinitions.push(`${nameVar}: String!`);

      variables[`boardId${i + index}`] = item.board_id;
      variables[`itemName${i + index}`] = item.item_name;

      const params = [`board_id: ${boardVar}`, `item_name: ${nameVar}`];

      if (groupId) {
        variableDefinitions.push(`${groupVar}: String`);
        variables[`groupId${i + index}`] = groupId;
        params.push(`group_id: ${groupVar}`);
      }

      if (item.column_values) {
        variableDefinitions.push(`${columnValuesVar}: JSON`);
        variables[`columnValues${i + index}`] = JSON.stringify(item.column_values);
        params.push(`column_values: ${columnValuesVar}`);
      }

      const mutationPart = `
        ${alias}: create_item(
          ${params.join(', ')}
        ) {
          id
          name
          column_values {
            id
            text
            value
            type
            column {
                title
                settings
            }
          }
          created_at
          updated_at
        }
      `;

      mutationParts.push(mutationPart);
    });

    const query = `
      mutation CreateItems(${variableDefinitions.join(', ')}) {
        ${mutationParts.join('\n')}
      }
    `;

    let batchResult: TBatchCreateResponse | undefined;
    try {
      batchResult = await callMondayAPI<TBatchCreateResponse>({
        query,
        variables,
        token,
      });
    } catch (error) {
      batchResult = parseMondayAnswer(error);
      if (!batchResult || batchResult.data) {
        batch.forEach((_, index) =>
          creation.notConfirmed(i + index + 1, error instanceof Error ? error.message : error)
        );
        break;
      }
    }

    const errors = Array.isArray(batchResult?.errors) ? batchResult.errors : [];
    const data = batchResult?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      // nothing of the request was carried out
      const text =
        (errors.length && getMondayErrorText(errors)) ||
        (typeof batchResult?.error_message === 'string' && batchResult.error_message);
      batch.forEach((_, index) =>
        text
          ? creation.refused(i + index + 1, text)
          : creation.notConfirmed(i + index + 1, 'the answer has no data')
      );
      break;
    }

    batch.forEach((_, index) => {
      const place = i + index + 1;
      const alias = `createItem${i + index}`;
      const item = data[alias];
      const own = errors.filter((error) => Array.isArray(error?.path) && error.path[0] === alias);
      if (item && (typeof item.id === 'string' || typeof item.id === 'number')) {
        creation.created(place, item.id);
        results[place - 1] = item;
      } else if (own.length) {
        creation.refused(place, getMondayErrorText(own));
      } else {
        creation.notConfirmed(
          place,
          errors.length ? getMondayErrorText(errors) : 'the answer does not give the ID of the item'
        );
      }
    });
  }

  creation.finish(MondayError);

  return results;
};

export const formatMondayRecords = async (options: {
  records: Record<string, any>[];
  token: string;
  boardId: string;
}): Promise<Record<string, any>[]> => {
  const { records, token, boardId } = options;

  const columns = await getMondayBoardFields(token, boardId);

  const formatRecord = (record: Record<string, any>): Record<string, any> => {
    const formattedRecord: Record<string, any> = {};

    Object.keys(record).forEach((key) => {
      const column = columns[key];

      if (!column) {
        return;
      }

      if (column.type === 'people' && record[key]?.length > 0) {
        formattedRecord[key] = {
          personsAndTeams: record[key],
        };
      } else if (column.type === 'dropdown') {
        formattedRecord[key] = {
          labels: record[key],
        };
      } else if (column.type === 'checkbox') {
        formattedRecord[key] = {
          checked: Boolean(record[key]),
        };
      } else {
        formattedRecord[key] = record[key];
      }
    });

    return formattedRecord;
  };

  return records.map((record) => formatRecord(record));
};

export const formatMondayRecordResponse = (
  records: TRecordResponse[]
): Array<Record<string, any>> => {
  return records.map((record) => {
    const columns: Record<string, any> = {};
    record.column_values?.forEach((column) => {
      let value: any = column.value;
      try {
        value = JSON.parse(column.value);
      } catch {
        // keep original value if parsing fails
      }

      if (column.type === 'people' && value?.personsAndTeams) {
        value = value.personsAndTeams;
      } else if (column.type === 'checkbox' && value?.checked !== undefined) {
        value = value.checked;
      } else if (column.type === 'status' && column.text !== null) {
        value = column.text;
      } else if (column.type === 'date' && value?.date) {
        value = value.date;
      } else if (column.type === 'dropdown' && value?.ids?.length && column.text) {
        value = column.text.split(', ');
      }

      columns[column.id] = value;
    });

    return {
      id: record.id,
      name: record.name,
      created_at: record.created_at,
      updated_at: record.updated_at,
      ...columns,
    };
  });
};

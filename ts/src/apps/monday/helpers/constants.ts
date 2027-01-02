import { isUsableCreatedId, RecordCreation } from '../../../global/helpers/record-creation';
import { MondayError } from '../constants';
import { sendMondayWrite } from './client';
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
    code?: string;
    status_code?: number;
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
  error_code?: string;
  status_code?: number;
};

/** monday.com's codes of an error after which a request may have been carried out; it can come with the status 200 */
const MONDAY_SERVER_ERROR_CODES = ['INTERNAL_SERVER_ERROR'];

/** If an error of monday.com, of the whole request or of one item, is a server error rather than a refusal */
const isMondayServerError = (error: TMondayError | TBatchCreateResponse | undefined): boolean => {
  const own = error as any;
  const code = own?.error_code ?? own?.extensions?.code;
  const status = Number(own?.status_code ?? own?.extensions?.status_code);
  return MONDAY_SERVER_ERROR_CODES.includes(code) || status === 408 || status >= 500;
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

/**
 * Creates items, 20 with one request, and gives them in the order of the items
 *
 * Each item of a request is a field of its own (createItem<n>): monday.com gives the created item there, or null and
 * an error with the field in its path, if it refused the item.  An answer without data refuses the whole request.  A
 * server error may have left items created: a status of 500 or more or 408 (see sendWrite()), no answer, and an error
 * with one of MONDAY_SERVER_ERROR_CODES or such a status inside it, also with the status 200, as the error of the whole
 * request or of one item.  The first request with an item that was not
 * created ends the call with an error that says what became of each item (see RecordCreation); no other request is
 * sent.
 *
 * @param table the name of the board, for the text of the error
 */
export async function batchCreateMondayItems(
  items: TBatchCreateItem[],
  token: string,
  groupId: string | undefined,
  table: string
): Promise<TRecordResponse[]>;
export async function batchCreateMondayItems<T>(
  items: TBatchCreateItem[],
  token: string,
  groupId: string | undefined,
  table: string,
  format: (items: TRecordResponse[]) => T
): Promise<T>;
export async function batchCreateMondayItems<T = TRecordResponse[]>(
  items: TBatchCreateItem[],
  token: string,
  groupId: string | undefined,
  table: string,
  format?: (items: TRecordResponse[]) => T
): Promise<T> {
  const BATCH_SIZE = 20;
  const creation = new RecordCreation(table, items.length);
  const results: TRecordResponse[] = [];

  for (let i = 0; i < items.length && !creation.failed; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);

    const mutationParts: string[] = [];
    const variableDefinitions: string[] = [];
    const variables: Record<string, any> = {};

    for (let index = 0; index < batch.length; ++index) {
      const item = batch[index];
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
        try {
          variableDefinitions.push(`${columnValuesVar}: JSON`);
          variables[`columnValues${i + index}`] = JSON.stringify(item.column_values);
          params.push(`column_values: ${columnValuesVar}`);
        } catch (error) {
          creation.refused(i + index + 1, error instanceof Error ? error.message : String(error));
          break;
        }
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
    }
    if (creation.failed) {
      break;
    }

    const query = `
      mutation CreateItems(${variableDefinitions.join(', ')}) {
        ${mutationParts.join('\n')}
      }
    `;

    let batchResult: TBatchCreateResponse | undefined;
    let answerText = '';
    let status: number;
    try {
      const { response, text, data } = await sendMondayWrite({ query, variables, token });
      batchResult = data;
      answerText = text.trim();
      status = response.status;
    } catch (error) {
      // a server error, or no answer: the items may have been created
      batch.forEach((_, index) =>
        creation.notConfirmed(i + index + 1, error instanceof Error ? error.message : error)
      );
      break;
    }

    const errors = Array.isArray(batchResult?.errors) ? batchResult.errors : [];
    const data = batchResult?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      // nothing of the request was carried out, unless monday.com gave a server error
      const text =
        (errors.length && getMondayErrorText(errors)) ||
        (typeof batchResult?.error_message === 'string' && batchResult.error_message) ||
        (status >= 400 && (answerText || `HTTP status ${status}`));
      const unclear = !text || isMondayServerError(batchResult) || errors.some(isMondayServerError);
      batch.forEach((_, index) =>
        unclear
          ? creation.notConfirmed(i + index + 1, text || 'the answer has no data')
          : creation.refused(i + index + 1, text)
      );
      break;
    }

    batch.forEach((_, index) => {
      const place = i + index + 1;
      const alias = `createItem${i + index}`;
      const item = data[alias];
      const own = errors.filter((error) => Array.isArray(error?.path) && error.path[0] === alias);
      if (item && isUsableCreatedId(item.id)) {
        creation.created(place, item.id);
        results[place - 1] = item;
      } else if (own.length && !own.some(isMondayServerError)) {
        creation.refused(place, getMondayErrorText(own));
      } else {
        creation.notConfirmed(
          place,
          errors.length ? getMondayErrorText(errors) : 'the answer does not give the ID of the item'
        );
      }
    });
  }

  let formatted: T | undefined;
  if (!creation.failed && format) {
    try {
      formatted = format(results);
    } catch (error) {
      creation.afterwards(
        `formatting the created items failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(MondayError);

  return format ? (formatted as T) : (results as unknown as T);
}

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

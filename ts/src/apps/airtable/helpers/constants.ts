import { TQoreType } from '@qoretechnologies/ts-toolkit';
import Airtable from 'airtable';
import { nextListPositionIfAny } from '../../../global/helpers/list-position';
import {
  isReadMethod,
  UnconfirmedRequestError,
  UNREADABLE,
} from '../../../global/helpers/unconfirmed-request';
import { sendAirtableWrite } from './send-write';

type TRunAction = InstanceType<typeof Airtable.Base>['runAction'];

const isString = (value: any): boolean => typeof value === 'string';
const isRecord = (value: any): boolean => isString(value?.id);

/** The library's requests are for a table, for one of its records, and a list of records that is requested with POST */
const parseRequest = ([method, path]: Parameters<TRunAction>) => {
  const [, recordId] = path.split('/').filter(Boolean);
  const isPost = method.toUpperCase() === 'POST';
  const isListRequest = isPost && recordId === 'listRecords';

  return {
    recordId: isListRequest ? undefined : recordId,
    isRead: isListRequest || isReadMethod(method),
    isDelete: method.toUpperCase() === 'DELETE',
    isPost,
  };
};

/** Gives the reason for which the answer is not the one to this request, if there is one */
const getAnswerFault = (request: Parameters<TRunAction>, body: any): string | undefined => {
  const [, , query, data] = request;
  const { recordId, isRead, isDelete, isPost } = parseRequest(request);
  const sent = isRead ? undefined : (data ?? query)?.records;
  const isOne = !!recordId || (isPost && !isRead && !Array.isArray(sent));
  const records = isOne ? [body] : body?.records;

  if (!Array.isArray(records) || !records.every(isRecord)) {
    return UNREADABLE;
  }
  if (isRead || (isOne && !recordId)) {
    return undefined;
  }
  // an update that can also create sends records without an ID
  const sentIds: string[] = recordId
    ? [recordId]
    : (sent ?? []).map((record: any) => record?.id ?? record).filter(isString);
  const isConfirmed = (id: string): boolean =>
    records.some((record) => record.id === id && (!isDelete || record.deleted === true));

  return sentIds.every(isConfirmed) && (!isPost || records.length === sent.length)
    ? undefined
    : 'the answer is not the one to this request';
};

/**
 * The client library takes every answer with a status below 400 as the records that it asked for.  Its code for the
 * answer runs where no caller can catch an error, so that a call with another answer would never end.  Such an answer
 * is given to it as an error, and so is one that does not confirm what the request writes.
 *
 * The library sends each request with this function; one that writes is sent by sendAirtableWrite().
 */
class CheckedAirtableBase extends Airtable.Base {
  runAction(...request: Parameters<TRunAction>): void {
    const [method, path, query, data, callback] = request;
    const { isRead } = parseRequest(request);
    const done: typeof callback = (error, response, body) => {
      const fault = error ? undefined : getAnswerFault(request, body);
      if (!fault) {
        callback(error, response, body);
      } else if (isRead) {
        callback(new Error(`The service answered, but ${fault}`));
      } else {
        callback(new UnconfirmedRequestError(response?.statusCode, fault));
      }
    };

    if (isRead) {
      super.runAction(method, path, query, data, done);
    } else {
      sendAirtableWrite(this, method.toUpperCase(), path, query, data).then(
        (answer) => done(null, answer.response, answer.data),
        done
      );
    }
  }
}

/** The most records on a page of a listing. */
export const AIRTABLE_MAX_PAGE_SIZE = 100;

export const createAirtableClient = (apiKey: string) => {
  const client = new Airtable({
    apiKey,
  });

  return { base: (baseId: string) => new CheckedAirtableBase(client, baseId) };
};

/**
 * Makes a table end its read of records with an error when a page gives a position that an earlier page gave already.
 * The library goes from page to page itself and does not hand out the position, so each answer is checked here.
 */
export const endRepeatedAirtablePages = <T extends { _base: any }>(table: T): T => {
  const seen = new Set<string>();
  const base = table._base;
  const runAction = base.runAction;
  base.runAction = (method: any, path: any, query: any, body: any, callback: any) =>
    runAction.call(base, method, path, query, body, (error: any, response: any, result: any) => {
      try {
        if (!error) {
          nextListPositionIfAny(
            result?.offset,
            seen,
            'Airtable, records',
            result?.records?.length ?? 0
          );
        }
      } catch (repeated) {
        callback(repeated);
        return;
      }
      callback(error, response, result);
    });
  return table;
};

export const AirtableReadTypeToQoreTypeMap: Record<string, TQoreType> = {
  aiText: 'string',
  multipleAttachments: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        id: { type: 'string' },
        type: { type: 'string' },
        filename: { type: 'string' },
        height: { type: 'integer' },
        size: { type: 'integer' },
        url: { type: 'string' },
        width: { type: 'integer' },
        thumbnails: {
          type: {
            type: 'hash',
            fields: {
              full: {
                type: {
                  type: 'hash',
                  fields: {
                    url: { type: 'string' },
                    width: { type: 'integer' },
                    height: { type: 'integer' },
                  },
                },
              },
              large: {
                type: {
                  type: 'hash',
                  fields: {
                    url: { type: 'string' },
                    width: { type: 'integer' },
                    height: { type: 'integer' },
                  },
                },
              },
              small: {
                type: {
                  type: 'hash',
                  fields: {
                    url: { type: 'string' },
                    width: { type: 'integer' },
                    height: { type: 'integer' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  autoNumber: 'number',
  barcode: {
    type: 'hash',
    fields: {
      type: { type: 'string' },
      text: { type: 'string' },
    },
  },
  button: {
    type: 'hash',
    fields: {
      label: { type: 'string' },
      url: { type: 'string' },
    },
  },
  checkbox: 'bool',
  singleCollaborator: {
    type: 'hash',
    fields: {
      id: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      permissionsLevel: { type: 'string' },
      profilePicUrl: { type: 'string' },
    },
  },
  count: 'number',
  createdBy: {
    type: 'hash',
    fields: {
      id: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      permissionsLevel: { type: 'string' },
      profilePicUrl: { type: 'string' },
    },
  },
  createdTime: 'string',
  currency: 'softnumber',
  date: 'string',
  dateTime: 'string',
  duration: 'softnumber',
  email: 'string',
  formula: 'any',
  lastModifiedBy: {
    type: 'hash',
    fields: {
      id: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      permissionsLevel: { type: 'string' },
      profilePicUrl: { type: 'string' },
    },
  },
  lastModifiedTime: 'string',
  multipleRecordLinks: {
    type: 'list',
    element_type: 'string',
  },
  multilineText: 'string',
  multipleLookupValues: 'any',
  multipleCollaborators: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        id: { type: 'string' },
        email: { type: 'string' },
        name: { type: 'string' },
        permissionsLevel: { type: 'string' },
        profilePicUrl: { type: 'string' },
      },
    },
  },
  multipleSelects: {
    type: 'list',
    element_type: 'string',
  },
  number: 'number',
  percent: 'number',
  phoneNumber: 'string',
  rating: 'number',
  richText: 'string',
  rollup: 'softstring',
  singleLineText: 'string',
  singleSelect: 'string',
  externalSyncSource: 'string',
  url: 'string',
} as const;

export const AirtableWriteTypeToQoreTypeMap: Record<string, TQoreType> = {
  multipleAttachments: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        filename: { type: 'string', required: false },
        url: { type: 'string', required: true },
      },
    },
  },
  barcode: {
    type: 'hash',
    fields: {
      type: {
        type: 'string',
        required: false,
        allowed_values: [
          { value: 'upc', display_name: 'UPC' },
          { value: 'upce', display_name: 'UPC-E' },
          { value: 'ean13', display_name: 'EAN-13' },
          { value: 'ean8', display_name: 'EAN-8' },
          { value: 'code39', display_name: 'Code 39' },
          { value: 'code128', display_name: 'Code 128' },
        ],
        allowed_values_creatable: true,
      },
      text: { type: 'string', required: true },
    },
  },
  checkbox: 'bool',
  singleCollaborator: {
    type: 'hash',
    fields: {
      id: { type: 'string', required_groups: ['single_collaborator'] },
      email: { type: 'string', required_groups: ['single_collaborator'] },
    },
  },
  currency: 'softnumber',
  date: 'string',
  dateTime: 'date',
  duration: 'softnumber',
  email: 'string',
  multipleRecordLinks: {
    type: 'list',
    element_type: 'string',
  },
  multilineText: 'string',
  multipleCollaborators: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        id: { type: 'string', required_groups: ['single_collaborator'] },
        email: { type: 'string', required_groups: ['single_collaborator'] },
      },
    },
  },
  multipleSelects: {
    type: 'list',
    element_type: 'softstring',
  },
  number: 'number',
  percent: 'number',
  phoneNumber: 'string',
  rating: 'number',
  richText: 'string',
  singleLineText: 'string',
  singleSelect: 'string',
  externalSyncSource: 'string',
  url: 'string',
} as const;

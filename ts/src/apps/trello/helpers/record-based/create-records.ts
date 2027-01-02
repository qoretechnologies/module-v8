/**
 * Trello Create Records
 *
 * Creates new Trello cards (records) in a specific Board|List.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import {
  isUsableCreatedId,
  RecordCreation,
  startWrite,
} from '../../../../global/helpers/record-creation';
import { trelloClient } from '../../client';
import {
  getCustomFieldsForBoard,
  getIdsFromTablePath,
  transformCardToRecord,
  transformRecordToCardPayload,
  TrelloCard,
  TrelloRecordError,
} from './constants';

/**
 * Create new cards in a Trello list.
 * Accepts records in column format and returns created records in column format.
 */
export const createTrelloRecords: TQoreCreateRecordsFunction = async (ctx, records, opts) => {
  const { token, key } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'key'],
    ErrorClass: TrelloRecordError,
  });

  const tablePath = opts?.table;

  if (!tablePath) {
    throw new TrelloRecordError('Table path is required in opts.table');
  }

  try {
    // Parse table path to get board and list IDs
    const { boardId, listId } = await getIdsFromTablePath(tablePath, token, key);

    // Get custom field definitions
    const customFieldDefs = await getCustomFieldsForBoard({ token, key, boardId });

    // Convert column format to array of records
    const recordsArray = mapColumnFormatToObject(records);
    const createdRecords: Record<string, unknown>[] = [];

    // Create cards sequentially (Trello doesn't support batch create)
    const creation = new RecordCreation(tablePath, recordsArray.length);
    for (const [index, record] of recordsArray.entries()) {
      const place = index + 1;
      let stage: 'prepare' | 'send' | 'created' = 'prepare';
      try {
        const { cardPayload, customFieldUpdates } = transformRecordToCardPayload(
          record,
          customFieldDefs
        );

        // Build card params
        const cardParams: Record<string, string> = {
          idList: listId,
          name: (cardPayload.name as string) || 'Untitled Card',
        };

        if (cardPayload.desc) {
          cardParams.desc = cardPayload.desc as string;
        }
        if (cardPayload.due) {
          cardParams.due = cardPayload.due as string;
        }
        if (cardPayload.start) {
          cardParams.start = cardPayload.start as string;
        }
        if (cardPayload.pos) {
          cardParams.pos = String(cardPayload.pos);
        }
        if (cardPayload.idMembers) {
          cardParams.idMembers = (cardPayload.idMembers as string[]).join(',');
        }
        if (cardPayload.idLabels) {
          cardParams.idLabels = (cardPayload.idLabels as string[]).join(',');
        }

        // Create the card
        stage = 'send';
        const { response, text, data } = await startWrite(() =>
          trelloClient.createCard({ token, key, params: cardParams })
        );

        if (!response.ok) {
          creation.refused(place, text || response.statusText);
          break;
        }
        const createdCard = data as TrelloCard;
        if (typeof createdCard?.id !== 'string' || !isUsableCreatedId(createdCard.id)) {
          creation.notConfirmed(place, 'the answer does not give the ID of the card');
          break;
        }
        creation.created(place, createdCard.id);
        stage = 'created';
        // Set custom field values
        for (const cfUpdate of customFieldUpdates) {
          await trelloClient.put(
            `cards/${createdCard.id}/customField/${cfUpdate.fieldId}/item`,
            typeof cfUpdate.value === 'string'
              ? { idValue: cfUpdate.value }
              : { value: cfUpdate.value },
            { token, key }
          );
        }

        // Fetch the complete card with custom fields
        const completeCard = await trelloClient.get<TrelloCard>(`cards/${createdCard.id}`, {
          token,
          key,
          params: { customFieldItems: 'true' },
        });

        if (completeCard?.id !== createdCard.id) {
          creation.afterwards('the card read back does not have the created ID');
          break;
        }
        createdRecords.push(transformCardToRecord(completeCard, customFieldDefs));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (stage === 'created') {
          creation.afterwards(
            'setting custom fields or reading the created card failed: ' + reason
          );
        } else if (stage === 'prepare') {
          creation.refused(place, reason);
        } else {
          creation.sendFailed(place, error);
        }
      }
      if (creation.failed) break;
    }
    creation.finish(TrelloRecordError);

    return mapObjectToColumnFormat(createdRecords);
  } catch (error) {
    if (error instanceof TrelloRecordError) {
      throw error;
    }

    throw new TrelloRecordError(`Failed to create records: ${error}`);
  }
};

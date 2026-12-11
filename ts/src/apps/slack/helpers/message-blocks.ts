// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { SlackError } from '../constants';

// Common message block limits from https://docs.slack.dev/reference/block-kit/blocks/.
// This is a partial schema. Slack may add block types, elements, and properties independently.
const limits = {
  max_blocks: 50,
  block_id_chars: 255,
  section_text_chars: 3000,
  section_fields: 10,
  section_field_chars: 2000,
  header_chars: 150,
  action_elements: 25,
  context_elements: 10,
  image_alt_chars: 2000,
  image_url_chars: 3000,
  image_title_chars: 2000,
};

export const slackBlocksOption = {
  type: { type: 'list', element_type: 'hash' },
  required: false,
  metadata: { slack_block_kit: { limits } },
} satisfies TQoreOptions[string];

export const slackUnfurlOptions = {
  unfurl_links: { type: 'bool', required: false },
  unfurl_media: { type: 'bool', required: false },
} satisfies TQoreOptions;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function checkText(value: unknown, max: number, path: string) {
  if (
    typeof value !== 'string' ||
    !value.length ||
    (value.length > max && (value.length > 2 * max || [...value].length > max))
  ) {
    throw new SlackError(`${path} must contain 1 to ${max} characters`);
  }
}

function checkTextObject(value: unknown, max: number, path: string, plainOnly = false) {
  if (!isObject(value) || (value.type !== 'plain_text' && (plainOnly || value.type !== 'mrkdwn'))) {
    throw new SlackError(
      `${path} must be a ${plainOnly ? 'plain_text' : 'plain_text or mrkdwn'} object`
    );
  }
  checkText(value.text, max, path + '.text');
}

function checkList(value: unknown, max: number, path: string): unknown[] {
  if (!Array.isArray(value) || !value.length || value.length > max) {
    throw new SlackError(`${path} must contain 1 to ${max} items`);
  }
  return value;
}

export function validateSlackMessageBlocks(blocks: unknown, fallback: string) {
  if (blocks == null) return;
  if (!Array.isArray(blocks) || blocks.length > limits.max_blocks) {
    throw new SlackError(`blocks must be a list of at most ${limits.max_blocks} blocks`);
  }
  if (blocks.length && !fallback.trim()) {
    throw new SlackError('Provide fallback text for notifications and screen readers');
  }
  blocks.forEach((block: unknown, i) => {
    const path = `blocks[${i}]`;
    if (!isObject(block) || typeof block.type !== 'string' || !block.type.trim()) {
      throw new SlackError(`${path} must be an object with a block type`);
    }
    if (block.block_id !== undefined)
      checkText(block.block_id, limits.block_id_chars, path + '.block_id');
    switch (block.type) {
      case 'header':
        checkTextObject(block.text, limits.header_chars, path + '.text', true);
        break;
      case 'section':
        if (block.text !== undefined || block.fields === undefined) {
          checkTextObject(block.text, limits.section_text_chars, path + '.text');
        }
        if (block.fields !== undefined) {
          checkList(block.fields, limits.section_fields, path + '.fields').forEach((field, j) =>
            checkTextObject(field, limits.section_field_chars, `${path}.fields[${j}]`)
          );
        }
        break;
      case 'actions':
      case 'context':
      case 'rich_text': {
        const max =
          block.type === 'actions'
            ? limits.action_elements
            : block.type === 'context'
              ? limits.context_elements
              : undefined;
        const elements = block.elements;
        if (!Array.isArray(elements) || !elements.length) {
          throw new SlackError(path + '.elements must be a non-empty list');
        }
        if (max !== undefined && elements.length > max) {
          throw new SlackError(path + '.elements exceeds the limit of ' + max);
        }
        elements.forEach((element, j) => {
          if (!isObject(element) || typeof element.type !== 'string' || !element.type.trim()) {
            throw new SlackError(`${path}.elements[${j}] must be an object with an element type`);
          }
        });
        break;
      }
      case 'image':
        checkText(block.alt_text, limits.image_alt_chars, path + '.alt_text');
        if (block.image_url !== undefined) {
          checkText(block.image_url, limits.image_url_chars, path + '.image_url');
        } else if (
          !isObject(block.slack_file) ||
          ![block.slack_file.id, block.slack_file.url].some(
            (id) => typeof id === 'string' && id.trim()
          )
        ) {
          throw new SlackError(`${path} needs an image_url or a slack_file with an id or url`);
        }
        if (block.title !== undefined)
          checkTextObject(block.title, limits.image_title_chars, path + '.title', true);
        break;
    }
  });
}

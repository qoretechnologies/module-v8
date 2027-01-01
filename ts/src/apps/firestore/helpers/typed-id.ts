// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { checkPathId } from '../../../global/helpers/path-id';
import { FirestoreError } from '../constants';

/**
 * Checks the path of a collection and returns its names: one name, or also those of the documents and collections above
 * it, as in "users/anna/orders".  A "/" before the first name is left out.
 */
export const collectionNames = (path: unknown): string[] => {
  const text = checkPathId(path, 'collection_path', FirestoreError);
  const names = text.replace(/^\//, '').split('/');

  // a path with an even number of names is that of a document
  if (names.length % 2 === 0 || names.some((name) => !name.trim())) {
    throw new FirestoreError(
      'The option "collection_path" must be the ID of a collection, or its path such as "users/anna/orders"; got ' +
        JSON.stringify(text)
    );
  }

  return names;
};

/** Checks the ID of a document, which is one name, and returns it as text. */
export const checkDocumentId = (id: unknown): string => {
  const text = checkPathId(id, 'document_id', FirestoreError);

  if (text.includes('/')) {
    throw new FirestoreError(
      `The option "document_id" needs an ID; "${text}" contains a slash; put the path of the subcollection into the ` +
        'collection path'
    );
  }

  return text;
};

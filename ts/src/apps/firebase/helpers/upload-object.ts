// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { randomUUID } from 'crypto';
import { apiPath } from '../../../global/helpers/path-id';
import { FirebaseError } from '../constants';
import { FIREBASE_STORAGE_URL } from './constants';

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/** The value of a header line, which has no line break */
const HEADER_VALUE = /^[\x20-\x7e]+$/;

interface IUploadOptions {
  token: string;
  bucket: string;
  /** the name of the object in the bucket */
  name: string;
  content: Uint8Array;
  contentType?: string;
  /** custom metadata: the service keeps strings only */
  metadata?: Record<string, unknown>;
}

const getCustomMetadata = (metadata: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(metadata)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)])
  );

/**
 * Stores bytes as an object of Cloud Storage. An upload of the type "media" has the bytes only; metadata needs one of
 * the type "multipart", which has a JSON part before them. The length of the body is left to the client.
 */
export const uploadObject = async <ResponseType>(
  options: IUploadOptions
): Promise<ResponseType> => {
  const { token, bucket, name, content, metadata } = options;
  const contentType = options.contentType || DEFAULT_CONTENT_TYPE;
  if (!HEADER_VALUE.test(contentType)) {
    throw new FirebaseError('The MIME type of the file has a character that is not allowed');
  }

  const custom = getCustomMetadata(metadata ?? {});
  let uploadType = 'media';
  let type = contentType;
  let body = content as BodyInit;
  if (Object.keys(custom).length) {
    const boundary = `qore-${randomUUID()}`;
    uploadType = 'multipart';
    type = `multipart/related; boundary=${boundary}`;
    body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify({ name, metadata: custom })}\r\n` +
          `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
      ),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
  }

  const params = new URLSearchParams({ uploadType, name });
  const response = await fetch(
    `${FIREBASE_STORAGE_URL}${apiPath`/upload/storage/v1/b/${bucket}/o`}?${params}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': type },
      body,
    }
  );
  const text = await response.text();
  let answer: any;
  try {
    answer = JSON.parse(text);
  } catch {
    // an error page, or an answer that is not complete
  }
  if (!response.ok) {
    throw new FirebaseError(
      `${answer?.error?.message || 'the service refused the file'} (HTTP status ${response.status})`
    );
  }
  if (!answer?.name) {
    throw new FirebaseError('The answer of the service does not describe the stored file');
  }

  return answer;
};

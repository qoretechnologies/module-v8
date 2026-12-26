// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Refuses an occurrence ID that is given without a value.
 *
 * Zoom changes or deletes the whole series if it gets no occurrence ID, so an ID that got lost before the call must not
 * be sent as if no occurrence was chosen.
 *
 * @param request the request of an action that changes or deletes a meeting or a webinar
 */
export const checkZoomOccurrenceId = (request: any): any => {
  const query = request?.query;

  if (query && 'occurrence_id' in query && !String(query.occurrence_id ?? '').trim()) {
    throw new Error(
      'The occurrence ID is empty; leave it out to change or delete the whole series of a recurring meeting or webinar'
    );
  }

  return request;
};

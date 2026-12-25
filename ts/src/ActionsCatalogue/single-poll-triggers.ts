// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The triggers that a host can run for single polls (see `ITriggerCheckpoint.poll`), by the name of their app.
 *
 * A trigger belongs here once it uses one of the polling helpers and its listing is complete in a single poll: it
 * reads all pages, asks from the time of the last poll on, and states the creation time of its items if they have
 * one. See "Single Polls" in `design/triggers-and-events-guide.md`.
 *
 * The names are written out, since importing them would load a part of every listed app at the start.
 */
export const SINGLE_POLL_TRIGGERS: Readonly<Record<string, readonly string[]>> = {
  Zoom: ['new_meeting', 'new_meeting_summary', 'new_webinar'],
};

/** Whether a host can run a trigger for single polls. */
export const supportsSinglePoll = (app: string, action: string): boolean =>
  Object.hasOwn(SINGLE_POLL_TRIGGERS, app) && SINGLE_POLL_TRIGGERS[app].includes(action);

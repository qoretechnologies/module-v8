// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ActionsCatalogue,
  CATALOGUE_PROTOCOL_VERSION,
  withCheckpointSupport,
} from '../ActionsCatalogue';
import { SINGLE_POLL_TRIGGERS, supportsSinglePoll } from '../ActionsCatalogue/single-poll-triggers';

const APPS_DIR = join(__dirname, '../apps');

/**
 * The files of the triggers with a polling loop of their own, which does not end after one poll. None of these can
 * be on the list before it uses one of the helpers.
 */
const OWN_LOOPS = [
  'mailchimp/triggers/email-opened.trigger.ts',
  'mailchimp/triggers/new-subscriber.trigger.ts',
  'mailchimp/triggers/new-unsubscriber.trigger.ts',
  'open-weather-map/triggers/temperature-threshold.trigger.ts',
  'open-weather-map/triggers/weather-condition-change.trigger.ts',
  'slack/triggers/app-mention.trigger.ts',
  'slack/triggers/new-message.trigger.ts',
];

const HELPER_CALL = /\bpoll(Created|Updated)ItemsForTrigger\s*(<|\()/;

/** Source text without its comments, in which a trigger may only mention a helper. */
const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** The files of the apps that define an event function, each with whether it calls a polling helper. */
const eventFunctionFiles = readdirSync(APPS_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts'))
  .map((file) => ({ file, source: withoutComments(readFileSync(join(APPS_DIR, file), 'utf8')) }))
  .filter(({ source }) => /\bevent_function\b/.test(source))
  .map(({ file, source }) => ({
    file,
    source,
    usesHelper: HELPER_CALL.test(source),
  }));

const catalogue = new ActionsCatalogue();
const registered: any[] = [];

beforeAll(() => {
  catalogue.initializeCatalogue();
  catalogue.loadAllNewApps();
  catalogue.registerAppActions({
    getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
    registerDiscoveryInventory: () => undefined,
    registerApp: () => undefined,
    registerExistingApp: () => undefined,
    registerAction: (action) => registered.push(action),
    registerOrSkipApp: (_folder, register) => register(),
    registerOrSkipExistingApp: (_name, register) => register(),
  });
});

describe('triggers for single polls', () => {
  it('knows for every event function whether it uses a polling helper', () => {
    expect(eventFunctionFiles.length).toBeGreaterThan(140);
    // a new trigger with a loop of its own belongs into OWN_LOOPS, and cannot run for single polls
    expect(
      eventFunctionFiles
        .filter(({ usesHelper }) => !usesHelper)
        .map(({ file }) => file)
        .sort()
    ).toEqual(OWN_LOOPS);
  });

  it('lists only registered triggers that use a polling helper', () => {
    for (const [app, actions] of Object.entries(SINGLE_POLL_TRIGGERS)) {
      expect(new Set(actions).size).toBe(actions.length);

      const dir = Object.keys(catalogue.apps).find((key) => catalogue.apps[key].name === app);

      for (const action of actions) {
        const trigger = registered.find((entry) => entry.app === app && entry.action === action);
        expect([app, action, typeof trigger?.event_function]).toEqual([app, action, 'function']);

        const files = eventFunctionFiles.filter(
          ({ file, source }) => file.startsWith(`${dir}/`) && source.includes(`'${action}'`)
        );
        expect([app, action, files.map(({ usesHelper }) => usesHelper)]).toEqual([
          app,
          action,
          [true],
        ]);
      }
    }
  });

  it('marks the listed triggers for the module, and nothing else', () => {
    const marked = registered
      .filter((action) => 'single_poll' in action)
      .map(({ app, action, single_poll }) => [app, action, single_poll])
      .sort();

    expect(marked).toEqual([
      ['Zoom', 'new_meeting', true],
      ['Zoom', 'new_meeting_summary', true],
      ['Zoom', 'new_webinar', true],
    ]);
  });

  it('does not mark an action of the same name without an event function', () => {
    const action: any = {
      app: 'Zoom',
      action: 'new_meeting',
      action_code: 2,
      api_function: () => 1,
    };

    expect(withCheckpointSupport(action)).toBe(action);
  });

  it('supports no trigger of an unknown app', () => {
    expect(supportsSinglePoll('Zoom', 'new_meeting')).toBe(true);
    expect(supportsSinglePoll('Zoom', 'x')).toBe(false);
    expect(supportsSinglePoll('zoom', 'new_meeting')).toBe(false);
    expect(supportsSinglePoll('constructor', 'name')).toBe(false);
  });
});

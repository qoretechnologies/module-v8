import * as fs from 'node:fs';
import * as path from 'node:path';
import en from '../i18n/en';
import appContracts from '../schema-cache/app-contracts.json';
import hubspotContract from '../schema-cache/hubspot-contract.json';

/**
 * Every label an app shows a person (the name of an action, a trigger, an option or a field) is written in sentence
 * case: only its first word starts with a capital letter. Words keep their capitals when they are written that way
 * on purpose: words in capitals (API, URL), words with a capital after their first letter (OAuth2, HubSpot), the
 * app's own name, any app's full name, and the product names below.
 */
const PRODUCT_NAMES = new Set([
  'Google',
  'Microsoft',
  'Outlook',
  'Excel',
  'Word',
  'Slack',
  'Gmail',
  'YouTube',
  'Shopify',
  'Stripe',
  'PayPal',
  'Zoom',
  'Qorus',
  'Qore',
]);

// a product's name of more than one word, kept as it is written
const PRODUCT_PHRASES = [
  'Google Analytics',
  'Google Calendar',
  'Google Drive',
  'Google Sheets',
  // a named BambooHR feature ("the Who's Out list")
  "Who's Out",
];

interface ILabel {
  app: string;
  label: string;
}

const appNames = Object.values(en.apps)
  .map((app) => (app as { displayName?: unknown }).displayName)
  .filter((name): name is string => typeof name === 'string');

const collectLabels = (app: string, node: unknown, labels: ILabel[], top = true): void => {
  if (!node || typeof node !== 'object') {
    return;
  }
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    // the app's own name is a name, not a label
    if (key === 'displayName' && typeof value === 'string' && !top) {
      labels.push({ app, label: value });
    } else if (typeof value === 'object') {
      collectLabels(app, value, labels, false);
    }
  }
};

/** The words of a label after its first that start with a capital and are neither acronyms nor names */
export const titleCaseWords = (label: string, ownName: string): string[] => {
  // the app's own name is kept as it is written when it is used whole: a word of a longer name is a word like any
  // other ("Search contacts" in Google Contacts)
  const ownWords = new Set(ownName.includes(' ') ? [] : [ownName]);
  let text = label;
  for (const phrase of [ownName, ...appNames, ...PRODUCT_PHRASES]) {
    if (phrase.includes(' ')) {
      text = text.split(phrase).join(phrase.replace(/ /g, '\u0001'));
    }
  }
  return text
    .split(' ')
    .slice(1)
    .flatMap((word) => word.split('/'))
    .filter((word) => {
      if (word.includes('\u0001')) {
        return false;
      }
      const core = word.replace(/[^A-Za-z0-9]/g, '');
      if (core.length < 2 || !/^[A-Z]/.test(core)) {
        return false;
      }
      // capitals after the first letter: an acronym (URL) or a name written that way (HubSpot)
      if (core.slice(1) !== core.slice(1).toLowerCase()) {
        return false;
      }
      return !ownWords.has(core) && !PRODUCT_NAMES.has(core);
    });
};

describe('app labels', () => {
  const labels: ILabel[] = [];
  for (const [app, translation] of Object.entries(en.apps)) {
    // a fixture app for the module's own tests, not shown to anyone
    if (app.startsWith('_')) {
      continue;
    }
    collectLabels(app, translation, labels);
  }

  it('preserves the Google Ads product name in the connection picker', () => {
    expect(en.apps.GoogleAds.displayName).toBe('Google Ads');
  });

  it('finds the labels of every app', () => {
    expect(labels.length).toBeGreaterThan(3000);
  });

  it('writes every action, trigger, option and field label in sentence case', () => {
    const offenders = labels
      .map(({ app, label }) => ({
        app,
        label,
        words: titleCaseWords(
          label,
          String((en.apps as Record<string, { displayName?: unknown }>)[app].displayName ?? '')
        ),
      }))
      .filter(({ words }) => words.length)
      .map(({ app, label, words }) => `${app}: "${label}" (${words.join(', ')})`);
    expect(offenders).toEqual([]);
  });

  it('reads a title-case label as one', () => {
    expect(titleCaseWords('Create Contact List', 'Mautic')).toEqual(['Contact', 'List']);
    expect(titleCaseWords('Create contact list', 'Mautic')).toEqual([]);
    expect(titleCaseWords('Add a Google Analytics ID', 'Typeform')).toEqual([]);
    expect(titleCaseWords('Create Attio record', 'Attio')).toEqual([]);
  });
});

/**
 * The captions of the actions generated from the schemas of the schema cache are owned by its contracts
 * (app-contracts.json and hubspot-contract.json), not by the English translations above, and follow the same rule
 * (qore#8531)
 */
describe('schema-cache action captions', () => {
  interface IPresentation {
    display_name: string;
    short_desc: string;
  }

  const captions: ILabel[] = [];
  for (const contract of Object.values(appContracts.apps)) {
    for (const presentation of Object.values(contract.presentation as Record<string, IPresentation>)) {
      captions.push({ app: contract.app, label: presentation.display_name });
      captions.push({ app: contract.app, label: presentation.short_desc });
    }
  }
  for (const schema of Object.values(hubspotContract.schemas)) {
    for (const operation of schema.operations) {
      captions.push({ app: 'HubSpot', label: operation.presentation.display_name });
      captions.push({ app: 'HubSpot', label: operation.presentation.short_desc });
    }
  }

  it('finds the captions of every contract', () => {
    // 230 actions of eight apps and 66 HubSpot operations, a name and a short description each
    expect(captions.length).toBeGreaterThanOrEqual(2 * (230 + 66));
  });

  it('writes every action name and its short description in sentence case', () => {
    const offenders = captions
      .map(({ app, label }) => ({ app, label, words: titleCaseWords(label, app) }))
      .filter(({ words }) => words.length)
      .map(({ app, label, words }) => `${app}: "${label}" (${words.join(', ')})`);
    expect(offenders).toEqual([]);
  });

  it('reads a title-case contract caption as one', () => {
    expect(titleCaseWords('List All Tickets', 'Freshdesk')).toEqual(['All', 'Tickets']);
    expect(titleCaseWords('Retrieve Companies', 'HubSpot')).toEqual(['Companies']);
    expect(titleCaseWords('Get customer by ID', 'Magento')).toEqual([]);
    expect(titleCaseWords('Update a checkitem on a card', 'Trello')).toEqual([]);
    expect(titleCaseWords('Search Contacts', 'Google Contacts')).toEqual(['Contacts']);
    expect(titleCaseWords('Search Google Contacts', 'Google Contacts')).toEqual([]);
    expect(titleCaseWords('Delete Zoom meeting recordings', 'Zoom')).toEqual([]);
  });
});

/**
 * What a person sees: the name of every action of every app as the app gives it in English, whether it comes from the
 * translations, from a contract or from the action itself, or is made from the action's ID (qore#8531)
 */
describe('action names shown by the apps', () => {
  const appsDir = path.join(__dirname, '../apps');
  const names: ILabel[] = [];
  for (const id of fs.readdirSync(appsDir).sort()) {
    // a directory without an app module holds helpers shared by other apps
    if (!fs.existsSync(path.join(appsDir, id, 'index.ts'))) {
      continue;
    }
    const app = require(`../apps/${id}`).default('en');
    for (const action of app.actions ?? []) {
      names.push({ app: String(app.display_name ?? id), label: String(action.display_name) });
    }
  }

  it('finds the actions of every app', () => {
    expect(names.length).toBeGreaterThan(1400);
  });

  it('shows every action name in sentence case', () => {
    const offenders = names
      .map(({ app, label }) => ({ app, label, words: titleCaseWords(label, app) }))
      .filter(({ words }) => words.length)
      .map(({ app, label, words }) => `${app}: "${label}" (${words.join(', ')})`);
    expect(offenders).toEqual([]);
  });
});

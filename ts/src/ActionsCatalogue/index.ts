import {
  IQoreApp,
  IQoreExistingApp,
  IQoreExistingAppWithActions,
  TQoreAppAction,
  TQoreApps,
  TQoreAppWithActions,
  TQoreCrudOptions,
  TQoreExistingApps,
  TQoreRecordBasedApp,
} from '@qoretechnologies/ts-toolkit';
import fs from 'fs';
import { omit } from 'lodash';
import path from 'path';
import businessCentral from '../apps/business-central';
import { Log } from '../decorators/Logger';
import { addGivenValues, mapCrudOptionsToApp, TQoreCrudOptionType } from '../global/helpers';
import L from '../i18n/i18n-node';
import { Locales } from '../i18n/i18n-types';
import {
  isTriggerCheckpoint,
  runWithTriggerCheckpoint,
} from '../global/helpers/trigger-checkpoint';
import { Debugger, DebugLevels } from '../utils/Debugger';
import { getOauth2ClientSecret } from '../utils/oauth2-client-secret';
import { supportsSinglePoll } from './single-poll-triggers';

if (process.env.TS_DEBUG) {
  Debugger.level = DebugLevels.Verbose;
}

export const CATALOGUE_PROTOCOL_VERSION = 4;

export interface IQoreApi {
  getCatalogueProtocolVersion: () => number;
  registerDiscoveryInventory: (inventory: Array<{ app: string; action?: string }>) => void;
  registerApp: (app: IQoreApp) => void;
  registerExistingApp: (app: IQoreExistingApp) => void;
  registerAction: (action: TQoreAppAction) => void;
  /** Calls `register`, which registers one custom app; if it throws, the app is removed again and the error logged. */
  registerOrSkipApp: (folder: string, register: () => void) => void;
  /** Calls `register`, which registers one existing app; if it throws, the app is left out and the error logged. */
  registerOrSkipExistingApp: (name: string, register: () => void) => void;
}

// Every callback this catalogue needs from the TypeScriptActionInterface module.
// The module builds the API hash from its own source, so a module older than this
// bundle simply omits the members it does not know about.  Asserting the whole set
// up front turns that into one line naming what is missing, instead of a TypeError
// raised many frames deep in a per-app registration loop (or, for a callback that
// is only used on some paths, a failure that appears much later).
const REQUIRED_QORE_API: ReadonlyArray<keyof IQoreApi> = [
  'getCatalogueProtocolVersion',
  'registerDiscoveryInventory',
  'registerApp',
  'registerExistingApp',
  'registerAction',
  'registerOrSkipApp',
  'registerOrSkipExistingApp',
];

/** Asserts that the Qore side provides every registration callback this bundle uses.
    Throws before anything is registered, so a version-skewed pair cannot half-register
    a catalogue. */
export const assertQoreApi = (api: IQoreApi): void => {
  const moduleVersion = typeof api?.getCatalogueProtocolVersion === 'function'
    ? api.getCatalogueProtocolVersion() : 1;
  if (moduleVersion !== CATALOGUE_PROTOCOL_VERSION) {
    throw new Error(
      `TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR: JS catalogue protocol ${CATALOGUE_PROTOCOL_VERSION}, ` +
      `Qore module protocol ${String(moduleVersion)}; rebuild and install the Qore module and JS dist ` +
      `from the same source revision, also each copy of it in the module directory of an application. Check ` +
      `QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT and QORE_MODULE_DIR.`
    );
  }
  const present = api ? Object.keys(api) : [];
  const missing = REQUIRED_QORE_API.filter(
    (name) => typeof (api as unknown as Record<string, unknown>)?.[name] !== 'function'
  );
  if (missing.length) {
    throw new Error(
      `the TypeScriptActionInterface module does not provide the registration ` +
        `${missing.length === 1 ? 'callback' : 'callbacks'} ${missing.join(', ')} required by this ` +
        `action catalogue build (provided: ${present.length ? present.join(', ') : '<none>'}); the module ` +
        `is older than this bundle -- rebuild and install the module, or rebuild this bundle from the ` +
        `same source revision as the module`
    );
  }
};

// Curated list of the app directories that make up NEW_APPS. These apps are
// loaded lazily by path on demand (loadAppFromPath) instead of being imported
// eagerly; this list is the lazy equivalent of the former NEW_APPS object and
// must be kept in sync with it (it deliberately excludes work-in-progress app
// directories that are not part of the catalogue).
const NEW_APP_DIRS: readonly string[] = [
  'active-campaign',
  'active-directory',
  'airtable',
  'amazon-cloudfront',
  'amazon-cloudwatch',
  'amazon-ec2',
  'amazon-lambda',
  'amazon-ses',
  'amazon-sns',
  'amazon-sqs',
  'asana',
  'attio',
  'azure-devops',
  'bamboohr',
  'baserow',
  'bigml',
  'brevo',
  'browse-ai',
  'calendly',
  'canva',
  'clickup',
  'contentful',
  'coppercrm',
  'craft',
  'esignature',
  'facebook-pages',
  'figma',
  'firebase',
  'firestore',
  'freshdesk',
  'front',
  'google-ads',
  'google-analytics',
  'google-chat',
  'google-contacts',
  'google-docs',
  'google-forms',
  'google-meet',
  'google-sheets',
  'google-tasks',
  'helpscout',
  'hubspot',
  'jira',
  'magento',
  'mailchimp',
  'mautic',
  'messenger360',
  'monday',
  'netsuite',
  'nocodb',
  'notion',
  'odoo',
  'open-weather-map',
  'openrouter',
  'outlook',
  'patreon',
  'paypal',
  'pipedrive',
  'pushover',
  'quickbooks',
  'seatable',
  'sendgrid',
  'sentry',
  'serenity',
  'shopify',
  'slack',
  'supabase',
  'survey-monkey',
  'teams',
  'telegram',
  'todoist',
  'trello',
  'twilio',
  'typeform',
  'webflow',
  'youtube',
  'zendesk',
  'zohocrm',
  'zoom',
];

const EXISTING_APPS = {
  businessCentral,
} as const;

/** A custom app, or the error of one that could not be loaded; it is reported when the catalogue is registered. */
interface ICustomApp {
  /** The name of the folder, which is the key of the app in the catalogue. */
  key: string;
  app?: TQoreAppWithActions;
  error?: unknown;
}

// by the path of the folder: a folder of CUSTOM_APPS_DIR does not hide one of the package that has its name
const CUSTOM_APPS: Record<string, ICustomApp> = {};

/* Get all the default exports from the folders inside this folder */
const appsDir = path.resolve(path.join(__dirname, '..', 'customApps'));

/** Whether nothing at all is at this path: a dangling link is something, and a path that cannot be read is an error. */
const isAbsent = (target: string): boolean => {
  try {
    fs.lstatSync(target);
    return false;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return true;
    }
    throw err;
  }
};

const importIndexFilesFromDir = (dir: string) => {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    // a build or a CUSTOM_APPS_DIR with no custom apps has no such folder; that is no apps. Any other failure to read
    // it is reported, so that a customer's apps do not silently disappear
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' && isAbsent(dir)) {
      return;
    }
    throw err;
  }
  entries.forEach((subDir) => {
    const folder = path.join(dir, subDir);
    const indexPath = path.join(folder, 'index.js');

    // an app that cannot be loaded is left out; it must not take the other apps of the catalogue with it
    try {
      if (fs.statSync(folder).isDirectory() && fs.existsSync(indexPath)) {
        const app = require(indexPath).default;
        if (!app || typeof app !== 'object') {
          throw new Error(`${indexPath} has no app as its default export`);
        }
        // the copy reads the app's properties here, so that one that throws is an error of this app only
        CUSTOM_APPS[folder] = { key: subDir, app: { ...app } };
      }
    } catch (error) {
      CUSTOM_APPS[folder] = { key: subDir, error };
    }
  });
};

// Load our custom apps
importIndexFilesFromDir(appsDir);
// Load user defined custom apps
if (process.env.CUSTOM_APPS_DIR) {
  // Resolve once against the catalogue entry point, including when a pool recreates the program.
  importIndexFilesFromDir(path.resolve(__dirname, '..', process.env.CUSTOM_APPS_DIR));
}

/**
 * Publishes the host's durable checkpoint API to an action's event function.
 *
 * Qore calls an event function with `(context, update, should_stop, checkpoint)`. Threading that fourth
 * argument through every trigger and on into its polling helper would mean touching every trigger for a
 * concern none of them expresses directly, so it is published here instead: the event function still runs
 * with its own signature, and `getTriggerCheckpoint()` resolves the API for whatever polling helper it
 * calls, however deep the async call stack goes.
 *
 * The original function is also called with the checkpoint as its fourth argument, so a trigger that wants
 * to drive the cursor itself can simply declare the parameter.
 *
 * An action that the host can also run for single polls gets `single_poll: true`, which the module reads and
 * takes out of the registered action.
 *
 * @param action - the action being registered.
 * @returns the action, with its event function wrapped when it has one.
 */
export const withCheckpointSupport = (action: TQoreAppAction): TQoreAppAction => {
  if (!('event_function' in action) || typeof action.event_function !== 'function') {
    return action;
  }

  const { event_function } = action;

  return {
    ...action,
    ...(supportsSinglePoll(action.app, action.action) && { single_poll: true }),
    // the original's return value is propagated: an async event function returns a promise that the
    // Qore side awaits, so discarding it here would let the host treat the function as already
    // finished and would swallow a rejection
    event_function: (
      context: Parameters<typeof event_function>[0],
      update: Parameters<typeof event_function>[1],
      should_stop: Parameters<typeof event_function>[2],
      checkpoint: unknown
    ): unknown =>
      runWithTriggerCheckpoint(isTriggerCheckpoint(checkpoint) ? checkpoint : undefined, () =>
        (event_function as (...args: unknown[]) => unknown)(
          context,
          update,
          should_stop,
          checkpoint
        )
      ),
  } as TQoreAppAction;
};

/** Returns the app; its creation of records gives the given value where the service's answer lacks one */
const withGivenValues = <T extends object>(app: T): T => {
  const { create_records } = app as Pick<TQoreRecordBasedApp, 'create_records'>;

  return create_records
    ? {
        ...app,
        create_records: async (...args: Parameters<typeof create_records>) =>
          addGivenValues(await create_records(...args), args[1]),
      }
    : app;
};

export class ActionsCatalogue {
  public readonly apps: TQoreApps = {};
  public readonly existingApps: TQoreExistingApps = {};

  constructor(public locale: Locales = 'en') {}

  @Log('Initializing the Actions Catalogue')
  registerAppActions(api: IQoreApi) {
    assertQoreApi(api);
    this.initializeCatalogue();

    // Register the existing apps first: a custom app with the name of one of them is refused, and not the existing app.
    // Each is registered by itself: one that cannot be registered, as its module is missing, is logged and left out
    Object.entries(this.existingApps).forEach(([key, existingApp]) => {
      api.registerOrSkipExistingApp(existingApp.name, () =>
        this.registerAppCollection(
          { [key]: existingApp },
          (app) => api.registerExistingApp(app),
          (action) => api.registerAction(action),
          api.registerDiscoveryInventory
        )
      );
    });

    // Register the custom apps one by one: one that cannot be loaded or registered is logged and left out
    Object.entries(CUSTOM_APPS).forEach(([folder, { key, app: loaded, error }]) => {
      api.registerOrSkipApp(folder, () => {
        if (!loaded) {
          throw error;
        }
        this.registerAppCollection(
          { [key]: loaded },
          (app) => api.registerApp(app),
          (action) => api.registerAction(action),
          api.registerDiscoveryInventory
        );
      });
    });

    // Register new apps; a custom app that could not be loaded did not take the place of the catalogue's app
    const loadedCustomApps = Object.values(CUSTOM_APPS)
      .filter(({ app }) => app)
      .map(({ key }) => key);
    this.registerAppCollection(
      omit(this.apps, loadedCustomApps) as TQoreApps,
      (app) => api.registerApp(app),
      (action) => api.registerAction(action),
      api.registerDiscoveryInventory
    );
  }

  registerCustomApp(api: IQoreApi, appFolder: string) {
    assertQoreApi(api);
    const appPath = path.resolve(appsDir, appFolder);
    const indexPath = path.join(appPath, 'index.js');

    if (fs.existsSync(indexPath)) {
      const app: TQoreAppWithActions = require(indexPath).default;

      this.registerAppCollection(
        { [appFolder]: app },
        (app) => api.registerApp(app),
        (action) => api.registerAction(action),
        api.registerDiscoveryInventory
      );
    } else {
      throw new Error(`Custom app ${appFolder} not found`);
    }
  }

  private registerAppCollection<
    T extends TQoreAppWithActions | IQoreExistingAppWithActions | TQoreRecordBasedApp,
  >(
    collection: Record<string, T>,
    registerAppFn: (app: Omit<T, 'actions'>) => void,
    registerActionFn: (action: TQoreAppAction) => void,
    registerInventoryFn: (inventory: Array<{ app: string; action?: string }>) => void
  ) {
    Object.keys(collection).forEach((appName) => {
      const collectionApp = collection[appName] as T;
      // Preserve the locale that produced all app/action/option prose.  The
      // Qore side transports this as provider provenance and must never infer
      // a source language from the text itself.
      const app = withGivenValues(
        this.withPresentationSourceLocale(omit(collectionApp, 'actions'))
      );

      let actions: TQoreAppAction[] = [];

      if ('actions' in collectionApp) {
        actions = collectionApp.actions;
      }

      // Publish the complete lightweight identity batch before the first Qore
      // schema conversion. If one app or action record is malformed, later
      // actions must remain visible to discovery qualification as missing
      // expected identities rather than disappearing behind the first error.
      registerInventoryFn([
        { app: app.name },
        ...actions.map((action) => ({
          app: action.app,
          action: action.action,
        })),
      ]);
      registerAppFn(app);
      actions.forEach((action) => registerActionFn(withCheckpointSupport(action)));
    });
  }

  public initializeCatalogue() {
    // NEW-style apps are no longer loaded eagerly here.  At runtime they are
    // registered as pending from the data provider index (resolved through the
    // generated directory<->app-name map, ts-app-dirs.yaml) and each app's
    // implementation is loaded on demand via loadAppFromPath(), so only the apps
    // actually used are ever parsed/instantiated.  Only the small "custom" and
    // "existing" app sets are initialized up front here; use loadAllNewApps() to
    // eagerly load the full NEW_APPS set (e.g. for tooling/tests).
    Object.values(CUSTOM_APPS).forEach(({ key, app }) => {
      if (app) {
        this.apps[key] = this.withPresentationSourceLocale({ ...app });
      }
    });

    Object.entries(EXISTING_APPS).forEach(([appName, getApp]) => {
      this.existingApps[appName] = this.withPresentationSourceLocale(getApp(this.locale));
    });
  }

  /** Apply locale groups, CRUD options and connection messages to a single
      NEW-style app (a locale-function export), producing the fully mapped app
      definition.  Extracted from the former eager initializeCatalogue() loop. */
  private processNewApp(getApp: (locale: Locales) => TQoreAppWithActions): TQoreAppWithActions {
    const app = getApp(this.locale);
    const localeGroups = (L[this.locale].apps as any)[app.name]?.groups;
    const localeConnectionMessage = (L[this.locale].apps as any)[app.name]?.connectionMessage;
    const connectionMessageTitle = localeConnectionMessage
      ? localeConnectionMessage.title()
      : undefined;
    const connectionMessageContent = localeConnectionMessage
      ? localeConnectionMessage.content()
      : undefined;

    const groups = localeGroups ? Object.values(localeGroups).map((fn: any) => fn()) : ['Other'];

    const crudOptionTypes: { key: string; localeKey: TQoreCrudOptionType }[] = [
      { key: 'search_options', localeKey: 'searchOptions' },
      { key: 'create_options', localeKey: 'createOptions' },
      { key: 'upsert_options', localeKey: 'upsertOptions' },
    ];

    const mappedCrudOptions: Record<string, TQoreCrudOptions> = {};
    for (const { key, localeKey } of crudOptionTypes) {
      const options = (app as unknown as Record<string, unknown>)[key] as
        | TQoreCrudOptions
        | undefined;
      if (options) {
        mappedCrudOptions[key] = mapCrudOptionsToApp(
          app.name as keyof typeof L.en.apps,
          options,
          localeKey,
          this.locale
        );
      }
    }

    const localizedApp = {
      ...app,
      ...mappedCrudOptions,
      groups,
      ...(connectionMessageTitle &&
        connectionMessageContent && {
          rest_modifiers: {
            ...(app.rest_modifiers || {}),
            messages: [
              {
                presentation_id: 'setup',
                intent: 'info',
                title: connectionMessageTitle,
                content: connectionMessageContent,
              },
            ],
          },
        }),
    };
    return this.withPresentationSourceLocale(localizedApp);
  }

  private withPresentationSourceLocale<T extends object>(app: T): T {
    (app as Record<string, unknown>).presentation_source_locale = this.locale;
    return app;
  }

  /** Load a single NEW-style app from its directory on demand and register its
      actions.  Called from the Qore side (initApp) for apps that were
      registered pending from the manifest, so only used apps are ever loaded
      (and only then is the app's SDK pulled in). */
  loadAppFromPath(api: IQoreApi, appPath: string): string {
    assertQoreApi(api);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(appPath);
    const getApp = mod && (mod.default || mod);
    if (typeof getApp !== 'function') {
      throw new Error(`App at ${appPath} does not export a locale function`);
    }
    const app = this.processNewApp(getApp);
    this.apps[app.name] = app;
    this.registerAppCollection(
      { [app.name]: app },
      (a) => api.registerApp(a),
      (action) => api.registerAction(action),
      api.registerDiscoveryInventory
    );
    // return the app name so the Qore side can build a dir <-> name map
    return app.name;
  }

  // Returns the curated list of NEW_APPS directory names so the Qore side can
  // load exactly the catalogue's apps (and not unrelated/WIP directories).
  public getNewAppDirs(): readonly string[] {
    return NEW_APP_DIRS;
  }

  /**
   * Eagerly load and map every NEW_APPS app into `this.apps`, keyed by directory
   * name. Runtime loads apps lazily on demand via loadAppFromPath(); this is
   * provided for tooling and tests that need the full catalogue in a Node
   * context (it is the eager equivalent of the former initializeCatalogue() loop).
   */
  public loadAllNewApps(): void {
    NEW_APP_DIRS.forEach((dir) => {
      // resolve relative to this module (../apps/<dir>) so the module loader
      // caches it the same way the former static imports did
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require(`../apps/${dir}`);
      const getApp = (mod && (mod.default || mod)) as (locale: Locales) => TQoreAppWithActions;
      this.apps[dir] = this.processNewApp(getApp);
    });
  }

  /**
   * Returns the operator's OAuth2 client secret of an app of the shipped catalogue, see getOauth2ClientSecret() in
   * utils/oauth2-client-secret.ts: any other name, and every call in a restricted program, gets "auto"
   */
  public getOauth2ClientSecret(appName: string): string {
    return getOauth2ClientSecret(appName);
  }
}

export const actionsCatalogue = new ActionsCatalogue();

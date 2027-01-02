import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { forEach } from 'lodash';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ActionsCatalogue, actionsCatalogue, assertQoreApi, CATALOGUE_PROTOCOL_VERSION, IQoreApi,
} from '../ActionsCatalogue';
import en from '../i18n/en';
import { APP_GROUPS, isValidAppGroup } from '../i18n/groups';

const collectErrors = (check: () => void, ctx: string, errors: string[]): void => {
  try {
    check();
  } catch {
    errors.push(ctx);
  }
};

describe('Qorus Apps Catalogue tests', () => {
  it('Publishes each complete identity batch before registration', () => {
    const catalogue = new ActionsCatalogue();
    catalogue.initializeCatalogue();
    catalogue.loadAllNewApps();

    const expected = new Map<string, Set<string>>();
    for (const app of [
      ...Object.values(catalogue.apps),
      ...Object.values(catalogue.existingApps),
    ]) {
      expected.set(
        app.name,
        new Set(('actions' in app ? app.actions : []).map((action) => action.action))
      );
    }
    const declared = new Set<string>();
    const checkAppBatch = (app: string): void => {
      expect(declared).toContain(`${app}/`);
      for (const action of expected.get(app) || []) {
        expect(declared).toContain(`${app}/${action}`);
      }
    };

    catalogue.registerAppActions({
      getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
      registerDiscoveryInventory: (inventory) => {
        inventory.forEach((identity) => declared.add(`${identity.app}/${identity.action || ''}`));
      },
      registerApp: (app) => checkAppBatch(app.name),
      registerExistingApp: (app) => checkAppBatch(app.name),
      registerOrSkipApp: (_folder, register) => register(),
      registerOrSkipExistingApp: (_name, register) => register(),
      registerAction: (action) => {
        expect(declared).toContain(`${action.app}/${action.action}`);
      },
    });
  });

  it('Rejects incompatible catalogue protocols before any app is registered', () => {
    const catalogue = new ActionsCatalogue();
    const api = {
      getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
      registerDiscoveryInventory: jest.fn(),
      registerApp: jest.fn(),
      registerExistingApp: jest.fn(),
      registerAction: jest.fn(),
      registerOrSkipApp: jest.fn(),
      registerOrSkipExistingApp: jest.fn(),
    };
    for (const version of [undefined, 1, 2, 3, 5, null, '4']) {
      const incompatible = { ...api, getCatalogueProtocolVersion: version === undefined
        ? undefined : () => version } as unknown as IQoreApi;
      expect(() => catalogue.registerAppActions(incompatible)).toThrow(
        /TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR: JS catalogue protocol 4, Qore module protocol/
      );
      expect(() => catalogue.registerAppActions(incompatible)).toThrow(/same source revision/);
    }
    expect(api.registerApp).not.toHaveBeenCalled();
    expect(api.registerExistingApp).not.toHaveBeenCalled();
    expect(api.registerAction).not.toHaveBeenCalled();
    expect(api.registerDiscoveryInventory).not.toHaveBeenCalled();
    expect(() => assertQoreApi(api)).not.toThrow();
    expect(() => assertQoreApi({ ...api, registerOrSkipExistingApp: undefined } as unknown as IQoreApi))
      .toThrow(/callback registerOrSkipExistingApp/);
    expect(() => assertQoreApi({ ...api, registerAction: undefined } as unknown as IQoreApi))
      .toThrow(/callback registerAction/);
    expect(() => assertQoreApi({ getCatalogueProtocolVersion: api.getCatalogueProtocolVersion } as IQoreApi))
      .toThrow(/registerDiscoveryInventory, registerApp, registerExistingApp, registerAction/);
    expect(() => assertQoreApi({ ...api, registerDiscoveryInventory: 'invalid' } as unknown as IQoreApi))
      .toThrow(/registerDiscoveryInventory/);
  });

  it('Should register the apps', () => {
    actionsCatalogue.initializeCatalogue();
    // NEW-style apps load lazily on demand at runtime; eagerly load the full set
    // here so this test can validate every app's metadata in a Node context.
    actionsCatalogue.loadAllNewApps();

    expect(actionsCatalogue.apps).toHaveProperty('zendesk');
    expect(actionsCatalogue.apps).toHaveProperty('asana');
    expect(actionsCatalogue.apps).toHaveProperty('esignature');

    const allErrors: string[] = [];

    forEach(actionsCatalogue.apps, (app) => {
      expect(
        (app as unknown as { presentation_source_locale?: string }).presentation_source_locale
      ).toBe('en');
      expect(app.display_name).not.toBeFalsy();
      expect(app.short_desc).not.toBeFalsy();
      expect(app.desc).not.toBeFalsy();

      if (app.swagger) {
        // Make sure the swagger file exists
        expect(readFileSync(join(__dirname, '..', app.swagger))).not.toBeFalsy();
      }

      expect(app.actions).not.toBeFalsy();
      expect(app.actions.length).toBeGreaterThan(0);

      forEach(app.actions, (action) => {
        expect(action.action).not.toBeFalsy();
        expect(action.app).not.toBeFalsy();
        expect(action.display_name).not.toBeFalsy();
        expect(action.short_desc).not.toBeFalsy();
        expect(action.desc).not.toBeFalsy();

        if ('options' in action) {
          const checkOption = (option: any, context: string) => {
            collectErrors(
              () => expect(option.display_name).not.toBeFalsy(),
              `${context}: "display_name" is missing/empty`,
              allErrors
            );
            collectErrors(
              () => expect(option.short_desc).not.toBeFalsy(),
              `${context}: "short_desc" is missing/empty`,
              allErrors
            );
            collectErrors(
              () => expect(option.desc).not.toBeFalsy(),
              `${context}: "desc" is missing/empty`,
              allErrors
            );
            collectErrors(
              () => expect(option.type).not.toBeFalsy(),
              `${context}: "type" is missing/empty`,
              allErrors
            );
            if (typeof option.type === 'object') {
              // Handle hash type with direct fields
              if (option.type.fields) {
                forEach(option.type.fields, (field, fieldKey) => {
                  checkOption(field, `${context} -> fields.${fieldKey}`);
                });
              }
              // Handle list type with element_type.fields (list of hash)
              if (option.type.element_type?.fields) {
                forEach(option.type.element_type.fields, (field, fieldKey) => {
                  checkOption(field, `${context} -> element_type.fields.${fieldKey}`);
                });
              }
            }
          };

          forEach(action.options, (option, key) => {
            const baseCtx = `${app.name} -> ${action.action} -> ${key}`;
            checkOption(option, baseCtx);
          });
        }

        if ('response_type' in action) {
          if (typeof action.response_type === 'string') {
            expect(action.response_type).not.toBeFalsy();
          } else if (action.response_type?.type === 'hash') {
            const responseTypeFields = action.response_type?.fields;
            if (responseTypeFields) {
              forEach(action.response_type?.fields, (responseType) => {
                expect(responseType.type).not.toBeFalsy();
              });
            }
          }
        }

        if ('swagger_path' in action) {
          expect(action.swagger_path.includes('undefined')).not.toBeTruthy();
        }
      });
    });

    forEach(actionsCatalogue.existingApps, (app) => {
      expect(
        (app as unknown as { presentation_source_locale?: string }).presentation_source_locale
      ).toBe('en');
    });

    if (allErrors.length > 0) {
      throw new Error(
        `Found ${allErrors.length} locale validation error(s):\n${allErrors.join('\n')}`
      );
    }
  });

  /** Runs `check` with CUSTOM_APPS_DIR set to `dir`, or unset, and on a freshly loaded catalogue module. */
  const withCustomAppsDir = (dir: string | undefined, check: () => void) => {
    const previous = process.env.CUSTOM_APPS_DIR;
    if (dir === undefined) {
      delete process.env.CUSTOM_APPS_DIR;
    } else {
      process.env.CUSTOM_APPS_DIR = dir;
    }
    try {
      jest.isolateModules(check);
    } finally {
      if (previous === undefined) {
        delete process.env.CUSTOM_APPS_DIR;
      } else {
        process.env.CUSTOM_APPS_DIR = previous;
      }
    }
  };

  const freshCatalogue = () => {
    const catalogueModule = require('../ActionsCatalogue') as typeof import('../ActionsCatalogue');
    const catalogue = new catalogueModule.ActionsCatalogue();
    catalogue.initializeCatalogue();
    return catalogue;
  };

  it('Ships no example or test custom app', () => {
    // a builder's own CUSTOM_APPS_DIR is not what the package ships
    withCustomAppsDir(undefined, () => {
      const catalogue = freshCatalogue();

      // every installation lists what src/customApps holds; the example of the format lives unbuilt in ts/examples
      const names = Object.values(catalogue.apps).map((app) => app.name);
      expect(names).not.toContain('External-app');
      expect(names.filter((name) => /test|example/i.test(name))).toEqual([]);
    });
  });

  it('Resolves a relative CUSTOM_APPS_DIR from the catalogue entry point', () => {
    withCustomAppsDir(join('..', 'examples', 'customApps'), () => {
      expect(freshCatalogue().apps.example.name).toBe('External-app');
    });
  });

  it('Registers the custom apps a CUSTOM_APPS_DIR holds', () => {
    const previous = process.env.CUSTOM_APPS_DIR;
    // the example of the custom app format: built and shipped by nothing, loaded here as a user's folder would be
    process.env.CUSTOM_APPS_DIR = join(__dirname, '..', '..', 'examples', 'customApps');
    try {
      jest.isolateModules(() => {
        const catalogueModule = require('../ActionsCatalogue') as typeof import('../ActionsCatalogue');
        const catalogue = new catalogueModule.ActionsCatalogue();
        catalogue.initializeCatalogue();
        expect(catalogue.apps).toHaveProperty('example');
        expect(catalogue.apps.example.name).toBe('External-app');
        expect(catalogue.apps.example.actions.map((action) => action.action)).toContain('custom-action');
        expect(
          (catalogue.apps.example as unknown as { presentation_source_locale?: string }).presentation_source_locale
        ).toBeTruthy();
      });
    } finally {
      if (previous === undefined) {
        delete process.env.CUSTOM_APPS_DIR;
      } else {
        process.env.CUSTOM_APPS_DIR = previous;
      }
    }
  });

  it('Treats a missing custom apps folder as no custom apps, and keeps the built-in apps', () => {
    withCustomAppsDir(join(__dirname, 'no-such-custom-apps-folder'), () => {
      const catalogue = freshCatalogue();
      // initializeCatalogue() registers the custom apps; the built-in ones load on demand
      expect(Object.keys(catalogue.apps)).toEqual([]);
      catalogue.loadAllNewApps();
      expect(catalogue.apps).toHaveProperty('zendesk');
    });
  });

  it('Registers each custom app by itself, and reports one that cannot be loaded only to its own registration', () => {
    const root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
    const app = (name: string): string =>
      `exports.default = { name: '${name}', actions: [{ app: '${name}', action: 'echo' }] };`;
    const files = {
      'a-first': app('First'),
      'b-syntax': 'exports.default = {',
      'c-throws': "throw new Error('made-up load error');",
      'd-no-export': 'exports.other = 1;',
      'e-getter': "exports.default = { get name() { throw new Error('made-up getter error'); } };",
      'f-refused': app('Refused'),
      'g-last': app('Last'),
    };
    try {
      forEach(files, (text, folder) => {
        mkdirSync(join(root, folder));
        writeFileSync(join(root, folder, 'index.js'), text);
      });
      withCustomAppsDir(root, () => {
        const catalogue = freshCatalogue();
        const registered: string[] = [];
        const skipped: Record<string, string> = {};
        catalogue.registerAppActions({
          getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
          registerDiscoveryInventory: () => undefined,
          registerApp: (item) => {
            if (item.name === 'Refused') {
              throw new Error('made-up refusal');
            }
            registered.push(item.name);
          },
          registerExistingApp: () => undefined,
          registerAction: (action) => registered.push(`${action.app}/${action.action}`),
          registerOrSkipExistingApp: (_name, register) => register(),
          registerOrSkipApp: (folder, register) => {
            try {
              register();
            } catch (error) {
              skipped[folder] = String(error);
            }
          },
        });
        // each app once, not again with the apps of the catalogue
        expect(registered.filter((name) => /^(First|Refused|Last)/.test(name)))
          .toEqual(['First', 'First/echo', 'Last', 'Last/echo']);
        expect(skipped).toEqual({
          [join(root, 'b-syntax')]: expect.stringContaining('SyntaxError'),
          [join(root, 'c-throws')]: expect.stringContaining('made-up load error'),
          [join(root, 'd-no-export')]: expect.stringContaining('has no app as its default export'),
          [join(root, 'e-getter')]: expect.stringContaining('made-up getter error'),
          [join(root, 'f-refused')]: expect.stringContaining('made-up refusal'),
        });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('Registers the app of the catalogue if a custom app with its folder name cannot be loaded', () => {
    const root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
    try {
      forEach(
        { slack: 'exports.default = {', trello: "exports.default = { name: 'Own', actions: [] };" },
        (text, folder) => {
          mkdirSync(join(root, folder));
          writeFileSync(join(root, folder, 'index.js'), text);
        }
      );
      withCustomAppsDir(root, () => {
        const catalogue = freshCatalogue();
        catalogue.loadAllNewApps();
        const registered: string[] = [];
        const skipped: string[] = [];
        catalogue.registerAppActions({
          getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
          registerDiscoveryInventory: () => undefined,
          registerApp: (app) => registered.push(app.name),
          registerExistingApp: () => undefined,
          registerAction: () => undefined,
          registerOrSkipExistingApp: (_name, register) => register(),
          registerOrSkipApp: (folder, register) => {
            try {
              register();
            } catch {
              skipped.push(folder);
            }
          },
        });
        expect(skipped).toEqual([join(root, 'slack')]);
        expect(registered.filter((name) => /^(Slack|Trello|Own)$/i.test(name))).toEqual(['Own', 'Slack']);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['BusinessCentral', 'businesscentral'])(
    'Refuses a custom app with the name %s of an existing app, and not the existing app',
    (name) => {
      const root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
      try {
        mkdirSync(join(root, 'same'));
        writeFileSync(join(root, 'same', 'index.js'), `exports.default = { name: '${name}', actions: [] };`);
        withCustomAppsDir(root, () => {
          const catalogue = freshCatalogue();
          const taken = new Set<string>();
          const calls: string[] = [];
          // the module refuses a name that is taken, in any case, for each kind of app
          const register = (kind: string) => (app: { name: string }): void => {
            if (taken.has(app.name.toLowerCase())) {
              throw new Error(`App "${app.name}" has already been registered`);
            }
            taken.add(app.name.toLowerCase());
            calls.push(`${kind} ${app.name}`);
          };
          const skipped: string[] = [];
          catalogue.registerAppActions({
            getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
            registerDiscoveryInventory: () => undefined,
            registerApp: register('app'),
            registerExistingApp: register('existing'),
            registerAction: () => undefined,
            registerOrSkipExistingApp: (_name, registerExisting) => registerExisting(),
            registerOrSkipApp: (folder, registerCustom) => {
              try {
                registerCustom();
              } catch (error) {
                skipped.push(`${folder}: ${String(error)}`);
              }
            },
          });
          expect(calls).toEqual(['existing BusinessCentral']);
          expect(skipped).toEqual([expect.stringContaining('already been registered')]);
        });
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  );

  it('Registers all other apps if an existing app cannot be registered, also a custom app with its name', () => {
    const root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
    try {
      forEach({ good: 'Good', same: 'BusinessCentral' }, (name, folder) => {
        mkdirSync(join(root, folder));
        writeFileSync(
          join(root, folder, 'index.js'),
          `exports.default = { name: '${name}', actions: [{ app: '${name}', action: 'echo' }] };`
        );
      });
      withCustomAppsDir(root, () => {
        const catalogue = freshCatalogue();
        catalogue.loadAllNewApps();
        const registered: string[] = [];
        const actions: string[] = [];
        const left: string[] = [];
        catalogue.registerAppActions({
          getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
          registerDiscoveryInventory: () => undefined,
          registerApp: (app) => registered.push(app.name),
          registerExistingApp: () => {
            throw new Error('made-up missing module');
          },
          registerAction: (action) => actions.push(`${action.app}/${action.action}`),
          registerOrSkipApp: (_folder, register) => register(),
          registerOrSkipExistingApp: (name, register) => {
            try {
              register();
            } catch (error) {
              left.push(`${name}: ${String(error)}`);
            }
          },
        });
        expect(left).toEqual(['BusinessCentral: Error: made-up missing module']);
        expect(registered.slice(0, 2)).toEqual(['Good', 'BusinessCentral']);
        expect(registered).toContain('Slack');
        // the actions of the app that is left out are not registered for the custom app
        expect(actions.filter((name) => name.startsWith('BusinessCentral/'))).toEqual(['BusinessCentral/echo']);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    ['a broken folder', 'exports.default = {', ['Package']],
    ['a good folder', "exports.default = { name: 'Own', actions: [] };", ['Package', 'Own']],
  ])('Registers a custom app of the package beside %s with its name in CUSTOM_APPS_DIR', (_what, text, expected) => {
    const root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
    const packageDir = join(__dirname, '..', 'customApps');
    try {
      mkdirSync(join(root, 'same'));
      writeFileSync(join(root, 'same', 'index.js'), text);
      withCustomAppsDir(root, () => {
        // the package ships no custom app: one is made up in its folder
        const actual = jest.requireActual<typeof import('fs')>('fs');
        const made = [join(packageDir, 'same'), join(packageDir, 'same', 'index.js')];
        const fake = {
          ...actual,
          readdirSync: (dir: string) => (dir === packageDir ? ['same'] : actual.readdirSync(dir)),
          statSync: (file: string) => actual.statSync(file === made[0] ? root : file),
          existsSync: (file: string) => made.includes(file) || actual.existsSync(file),
        };
        jest.doMock('fs', () => ({ __esModule: true, ...fake, default: fake }));
        jest.doMock(made[1], () => ({ default: { name: 'Package', actions: [] } }), { virtual: true });
        try {
          const registered: string[] = [];
          freshCatalogue().registerAppActions({
            getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
            registerDiscoveryInventory: () => undefined,
            registerApp: (app) => registered.push(app.name),
            registerExistingApp: () => undefined,
            registerAction: () => undefined,
            registerOrSkipExistingApp: (_name, register) => register(),
            registerOrSkipApp: (_folder, register) => {
              try {
                register();
              } catch {
                // the broken folder is left out
              }
            },
          });
          expect(registered).toEqual(expected);
        } finally {
          jest.dontMock('fs');
          jest.dontMock(made[1]);
        }
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  describe('A custom apps folder that cannot be read is an error, not "no apps"', () => {
    let root: string;

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'custom-apps-'));
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    const expectLoadFails = (dir: string, code: string) => {
      withCustomAppsDir(dir, () => {
        expect(() => require('../ActionsCatalogue')).toThrow(expect.objectContaining({ code }));
      });
    };

    it('reports a dangling symlink', () => {
      const link = join(root, 'apps');
      symlinkSync(join(root, 'removed-release'), link);
      expectLoadFails(link, 'ENOENT');
    });

    it('reports a path below a file', () => {
      const file = join(root, 'file');
      writeFileSync(file, '');
      expectLoadFails(join(file, 'apps'), 'ENOTDIR');
    });

    it('reports a file where the folder should be', () => {
      const file = join(root, 'file');
      writeFileSync(file, '');
      expectLoadFails(file, 'ENOTDIR');
    });

    // root reads through any permission
    (process.getuid?.() === 0 ? it.skip : it)('reports a parent it may not search', () => {
      const apps = join(root, 'parent', 'apps');
      mkdirSync(apps, { recursive: true });
      chmodSync(join(root, 'parent'), 0o000);
      try {
        expectLoadFails(apps, 'EACCES');
      } finally {
        chmodSync(join(root, 'parent'), 0o700);
      }
    });
  });

  it('Should have valid app-level groups in all locale files', () => {
    const errors: string[] = [];

    forEach(en.apps, (appLocale, appName) => {
      // Skip test apps
      if (appName.startsWith('_')) {
        return;
      }

      const groups = (appLocale as { groups?: string[] }).groups;

      if (groups && Array.isArray(groups)) {
        groups.forEach((group) => {
          if (!isValidAppGroup(group)) {
            errors.push(
              `${appName}: Invalid app group "${group}". ` +
                `Add it to APP_GROUPS in src/i18n/groups.ts or use an existing group.`
            );
          }
        });
      }
    });

    if (errors.length > 0) {
      const availableGroups = APP_GROUPS.join(', ');
      throw new Error(
        `Found ${errors.length} invalid app group(s):\n${errors.join('\n')}\n\n` +
          `Available groups: ${availableGroups}`
      );
    }
  });
});

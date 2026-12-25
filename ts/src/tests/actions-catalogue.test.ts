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
    };
    for (const version of [undefined, 1, 2, 4, null, '3']) {
      const incompatible = { ...api, getCatalogueProtocolVersion: version === undefined
        ? undefined : () => version } as unknown as IQoreApi;
      expect(() => catalogue.registerAppActions(incompatible)).toThrow(
        /TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR: JS catalogue protocol 3, Qore module protocol/
      );
      expect(() => catalogue.registerAppActions(incompatible)).toThrow(/same source revision/);
    }
    expect(api.registerApp).not.toHaveBeenCalled();
    expect(api.registerExistingApp).not.toHaveBeenCalled();
    expect(api.registerAction).not.toHaveBeenCalled();
    expect(api.registerDiscoveryInventory).not.toHaveBeenCalled();
    expect(() => assertQoreApi(api)).not.toThrow();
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

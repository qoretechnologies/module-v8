import { ActionsCatalogue } from '../ActionsCatalogue';

// A server serves each app's logo with its declared MIME type (an SVG as UTF-8 XML), so a logo that is not what it
// declares cannot be shown: Monday's base64 had one stray character, and Outlook's and Teams' logos were PNG images
// declared as SVG
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type TLogoInfo = {
  name: string;
  logo?: unknown;
  logo_file_name?: string;
  logo_mime_type?: string;
};

// returns what is wrong with a logo, or undefined when it is what it declares
export const logoProblem = (app: TLogoInfo): string | undefined => {
  if (typeof app.logo !== 'string' || !app.logo.length) {
    return 'no logo';
  }
  // the Qore side decodes each logo with parse_base64_string(), which needs the '=' padding that Node's decoder
  // tolerates the lack of
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(app.logo) || app.logo.length % 4 !== 0) {
    return 'the logo is not padded base64';
  }
  const data = Buffer.from(app.logo, 'base64');
  switch (app.logo_mime_type) {
    case 'image/svg+xml': {
      if (!app.logo_file_name?.endsWith('.svg')) {
        return `an SVG logo named ${app.logo_file_name}`;
      }
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      } catch {
        return 'the SVG logo is not UTF-8';
      }
      if (!/<svg[\s>]/.test(text) || !/<\/svg>\s*$/.test(text)) {
        return 'the SVG logo has no <svg> root element';
      }
      return undefined;
    }
    case 'image/png':
      if (!app.logo_file_name?.endsWith('.png')) {
        return `a PNG logo named ${app.logo_file_name}`;
      }
      if (!data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        return 'the PNG logo is not a PNG image';
      }
      return undefined;
    default:
      return `the logo MIME type ${app.logo_mime_type} is not image/svg+xml or image/png`;
  }
};

describe('App logos', () => {
  it('finds logos that are not what they declare', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>\n</svg>').toString('base64');
    const ok = { name: 'a', logo: svg, logo_file_name: 'a.svg', logo_mime_type: 'image/svg+xml' };
    expect(logoProblem(ok)).toBeUndefined();
    expect(logoProblem({ ...ok, logo: undefined })).toBe('no logo');
    expect(logoProblem({ ...ok, logo: 'not base64!' })).toBe('the logo is not padded base64');
    // valid base64 without its '=' padding decodes in Node, but not in Qore
    const padded = Buffer.from('<svg>x</svg>\n').toString('base64');
    expect(padded.endsWith('==')).toBe(true);
    expect(logoProblem({ ...ok, logo: padded })).toBeUndefined();
    expect(logoProblem({ ...ok, logo: padded.slice(0, -1) })).toBe('the logo is not padded base64');
    expect(logoProblem({ ...ok, logo: padded.slice(0, -2) })).toBe('the logo is not padded base64');
    // one stray character shifts every later byte: the text is no longer UTF-8
    const shifted = 'D' + Buffer.from('<svg>' + 'x'.repeat(30) + '</svg>').toString('base64');
    expect(logoProblem({ ...ok, logo: shifted.slice(0, shifted.length - (shifted.length % 4)) }))
      .toBe('the SVG logo is not UTF-8');
    expect(logoProblem({ ...ok, logo: Buffer.from('<html></html>').toString('base64') }))
      .toBe('the SVG logo has no <svg> root element');
    const png = Buffer.concat([PNG_SIGNATURE, Buffer.from([0, 0, 0, 13])]).toString('base64');
    expect(logoProblem({ ...ok, logo: png })).toBe('the SVG logo is not UTF-8');
    expect(logoProblem({ ...ok, logo: png, logo_file_name: 'a.png', logo_mime_type: 'image/png' }))
      .toBeUndefined();
    expect(logoProblem({ ...ok, logo: png, logo_mime_type: 'image/png' }))
      .toBe('a PNG logo named a.svg');
    expect(logoProblem({ ...ok, logo_file_name: 'a.png', logo_mime_type: 'image/png' }))
      .toBe('the PNG logo is not a PNG image');
    expect(logoProblem({ ...ok, logo_file_name: 'a.png' })).toBe('an SVG logo named a.png');
    expect(logoProblem({ ...ok, logo_mime_type: 'image/gif' }))
      .toBe('the logo MIME type image/gif is not image/svg+xml or image/png');
  });

  it('every app logo is what its MIME type declares', () => {
    const catalogue = new ActionsCatalogue();
    catalogue.initializeCatalogue();
    catalogue.loadAllNewApps();
    // a new app has its own logo; an existing app adds actions to an app of a Qore module, which has the logo
    const apps: TLogoInfo[] = [
      ...(Object.values(catalogue.apps) as TLogoInfo[]),
      ...(Object.values(catalogue.existingApps) as TLogoInfo[]).filter((app) => app.logo !== undefined),
    ];
    // the catalogue was loaded: it has dozens of apps with logos
    expect(Object.keys(catalogue.apps).length).toBeGreaterThan(50);
    const problems = apps
      .map((app) => ({ name: app.name, problem: logoProblem(app) }))
      .filter((p) => p.problem !== undefined);
    expect(problems).toEqual([]);
  });
});

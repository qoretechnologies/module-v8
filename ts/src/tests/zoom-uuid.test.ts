// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Zoom asks for the UUID of a meeting or a webinar to be encoded twice if it begins with "/" or contains "//". The
 * module does it for the variables that an action names in `double_encoded_path_vars` (see
 * test/ts-schema-request.qtest); a list that makes its own request does it itself.
 */

import fs from 'fs';
import path from 'path';
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { ZOOM_MEETINGS_ACTIONS } from '../apps/zoom/allowed-paths/meetings';
import { encodeZoomIdForPath } from '../apps/zoom/helpers/encode-uuid';
import { getZoomWebinarOccurrenceIdAllowedValues } from '../apps/zoom/helpers/get-webinar-occurrence-id-allowed-values';

jest.mock('@qoretechnologies/ts-toolkit', () => ({
  ...jest.requireActual('@qoretechnologies/ts-toolkit'),
  QorusRequest: { get: jest.fn() },
}));

const get = QorusRequest.get as unknown as jest.Mock;

type TParameter = {
  $ref?: string;
  name: string;
  in: string;
  description?: string;
  type?: string;
  schema?: { type: string };
};

const schema = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../schemas/zoom/meetings.swagger.json'), 'utf8')
);

/** The path variables of an action as the API's description has them */
const pathVariables = (swaggerPath: string): TParameter[] => {
  const [, url, method] = swaggerPath.match(/^(.*)\/([A-Z]+)$/)!;
  const parameters: TParameter[] = schema.paths[url][method.toLowerCase()].parameters ?? [];
  return parameters
    .map((parameter) =>
      parameter.$ref
        ? parameter.$ref
            .split('/')
            .slice(1)
            .reduce((value, key) => value[key], schema)
        : parameter
    )
    .filter((parameter) => parameter.in === 'path');
};

/** The names of the path variables that are strings: the ID is a number where the API's description says so */
const textVariables = (swaggerPath: string): string[] =>
  pathVariables(swaggerPath)
    .filter((parameter) => (parameter.type ?? parameter.schema?.type) === 'string')
    .map((parameter) => parameter.name);

const actions: any[] = ZOOM_MEETINGS_ACTIONS;

describe('the actions', () => {
  it('name the variable that can be a UUID', () => {
    const marked = actions.filter((action) => action.double_encoded_path_vars);
    expect(
      Object.fromEntries(marked.map((action) => [action.action, action.double_encoded_path_vars]))
    ).toEqual({
      pastMeetingParticipants: ['meetingId'],
      Getameetingsummary: ['meetingId'],
      recordingGet: ['meetingId'],
      recordingDelete: ['meetingId'],
      webinar: ['webinarId'],
      listWebinarParticipants: ['webinarId'],
    });
  });

  it.each(actions.map((action) => [action.action, action]))(
    '%s does so exactly if the API takes a UUID there',
    (_name, action) => {
      const uuids = textVariables(action.swagger_path).filter((name) =>
        ['meetingId', 'webinarId', 'meetingUUID', 'webinarUUID'].includes(name)
      );
      expect(action.double_encoded_path_vars ?? []).toEqual(uuids);
    }
  );

  it('run code of the app for a request only for the times and the occurrence of an event', () => {
    const converting = actions.filter((action) => action.request_data_converter);
    expect(converting.map((action) => action.action).sort()).toEqual([
      'meetingCreate',
      'meetingDelete',
      'meetingUpdate',
      'webinarCreate',
      'webinarDelete',
      'webinarUpdate',
    ]);
    // no UUID goes through this code
    expect(converting.filter((action) => action.double_encoded_path_vars)).toEqual([]);
  });

  it('have no description that asks the caller to encode a value', () => {
    const asking = actions.filter((action) => /encod/i.test(action.desc));
    expect(asking.map((action) => action.action)).toEqual([]);
  });

  it('say how to enter the UUID where the API asks the caller to encode it', () => {
    const described = actions.flatMap((action) =>
      Object.entries<any>(action.override_options ?? {})
        .filter(([, option]) => option.desc)
        .map(([name, option]) => {
          expect(option.desc).toMatch(/as Zoom shows it, without encoding it\.$/);
          return `${action.action}.${name}`;
        })
    );
    const asked = actions.flatMap((action) =>
      pathVariables(action.swagger_path)
        .filter((parameter) => /encod/i.test(parameter.description ?? ''))
        .map((parameter) => `${action.action}.${parameter.name}`)
    );
    expect(described).toEqual(asked);
    expect(asked).toHaveLength(5);
  });
});

const cases = [
  { what: 'a UUID with one slash inside', value: 'ab/c==', expected: 'ab%2Fc%3D%3D' },
  { what: 'a UUID that begins with a slash', value: '/abc==', expected: '%252Fabc%253D%253D' },
  { what: 'a UUID with two slashes', value: 'ab//c==', expected: 'ab%252F%252Fc%253D%253D' },
  { what: 'a UUID that ends with a slash', value: 'abc/', expected: 'abc%2F' },
  { what: 'a UUID without a slash', value: 'a+bc==', expected: 'a%2Bbc%3D%3D' },
  { what: 'a number as text', value: '85746065432', expected: '85746065432' },
  { what: 'a number', value: 85746065432, expected: '85746065432' },
];

describe('the occurrences of a webinar', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: { occurrences: [{ occurrence_id: '1' }] } });
  });

  it.each(cases)('are requested with $what as Zoom asks for it', async ({ value, expected }) => {
    expect(encodeZoomIdForPath(value)).toBe(expected);
    const values = await getZoomWebinarOccurrenceIdAllowedValues({
      conn_opts: { token: 'fixture-token' },
      opts: { webinarId: value },
    } as any);
    expect(values.map((item) => item.value)).toEqual(['1']);
    expect(get.mock.calls.map(([request]) => request.path)).toEqual([`/webinars/${expected}`]);
  });
});

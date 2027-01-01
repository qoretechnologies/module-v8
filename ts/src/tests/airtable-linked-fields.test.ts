// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import * as airtable from '../apps/airtable/helpers/constants';
import { getAirtableRecordCreateOptions } from '../apps/airtable/helpers/get-record-type';

const link = (id: string, name: string) => ({
  id,
  name,
  type: 'multipleRecordLinks',
  options: { linkedTableId: 'tblOther' },
});

const answer = {
  data: {
    tables: [
      {
        id: 'tblMain',
        name: 'Main',
        primaryFieldId: 'fldName',
        fields: [
          { id: 'fldName', name: 'Name', type: 'singleLineText' },
          link('fldFirst', 'First'),
          link('fldSecond', 'Second'),
        ],
      },
      {
        id: 'tblOther',
        name: 'Other',
        primaryFieldId: 'fldTitle',
        fields: [{ id: 'fldTitle', name: 'Title', type: 'singleLineText' }],
      },
    ],
  },
};

describe('Airtable fields that link to another table', () => {
  let get: jest.SpyInstance;
  let eachPage: jest.Mock;
  let table: jest.Mock;

  const getOptions = async () =>
    (await getAirtableRecordCreateOptions({
      base_id: 'appB',
      table_id: 'tblMain',
      token: 'made-up',
    })) as Record<string, any>;

  beforeEach(() => {
    get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(answer as any);
    eachPage = jest.fn(async (page: (records: any[], next: () => void) => void) =>
      page([{ id: 'rec1', fields: { fldTitle: 'One' } }], () => undefined)
    );
    // the app checks the positions of the pages in "_base"; this stand-in gives none
    table = jest.fn(() => ({ _base: {}, select: () => ({ eachPage }) }));
    jest
      .spyOn(airtable, 'createAirtableClient')
      .mockReturnValue({ base: () => ({ table }) } as any);
  });

  afterEach(() => jest.restoreAllMocks());

  it('reads nothing of the linked table before the choices are asked for', async () => {
    const options = await getOptions();
    expect(get).toHaveBeenCalledTimes(1);
    expect(eachPage).not.toHaveBeenCalled();
    for (const name of ['First', 'Second']) {
      expect(options[name].get_element_allowed_values).toBeInstanceOf(Function);
    }
  });

  it('gives the records of the linked table when the choices are asked for', async () => {
    const { First } = await getOptions();
    // the call has the options of the action, which name the table with the field
    const choices = await First.get_element_allowed_values({
      conn_opts: { token: 'made-up' },
      opts: { base_id: 'appB', table_id: 'tblMain' },
    });
    expect(choices).toEqual([{ value: 'rec1', display_name: 'One' }]);
    expect(table).toHaveBeenCalledWith('tblOther');
    expect(eachPage).toHaveBeenCalledTimes(1);
  });

  it('gives the error of a failed request to the caller that asked for the choices', async () => {
    const { First } = await getOptions();
    eachPage.mockRejectedValue(new Error('made-up failure'));
    await expect(
      First.get_element_allowed_values({ conn_opts: { token: 'made-up' } })
    ).rejects.toThrow('made-up failure');
  });
});

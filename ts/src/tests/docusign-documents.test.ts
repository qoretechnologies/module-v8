// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * DocuSign's description has one type for a document. The steps that use it say themselves whether they need the content
 * of the document. test/docusign-documents.qtest runs the steps.
 */

import docusign from '../apps/esignature';
import { ESIGNATURE_PATHS } from '../apps/esignature/constants';
import schema from '../schemas/esignature.swagger.json';

type TOption = { type?: unknown; required?: boolean };
type TMethods = Record<string, { override_options?: Record<string, TOption> } | undefined>;

describe('DocuSign: the content of a document', () => {
  const offered = Object.entries(ESIGNATURE_PATHS as Record<string, TMethods>).flatMap(
    ([path, methods]) =>
      Object.entries(methods).map(([method, action]) => ({
        name: `${method} ${path}`,
        options: action?.override_options ?? {},
        request: JSON.stringify(
          (schema.paths as Record<string, Record<string, { parameters?: unknown }>>)[path][
            method.toLowerCase()
          ].parameters
        ),
      }))
  );
  const documents = '/v2.1/accounts/{accountId}/envelopes/{envelopeId}/documents';

  it('is not required by the type, which all steps share', () => {
    const types = docusign('en').swagger_type_overrides as Record<string, TOption>;
    expect(Object.keys(types)).toContain('document.fileExtension');
    expect(types).not.toHaveProperty(['document.documentBase64']);
  });

  it('is required where documents are sent, and not where they are deleted', () => {
    // the steps with documents in their request
    const steps = offered.filter(({ request }) =>
      request.includes('#/definitions/envelopeDefinition"')
    );
    expect(steps.map(({ name }) => name).sort()).toEqual([
      `DELETE ${documents}`,
      'POST /v2.1/accounts/{accountId}/envelopes',
      `PUT ${documents}`,
    ]);
    const required = Object.fromEntries(
      steps.map(({ name, options }) => [name, options['documents.documentBase64']?.required])
    );
    expect(required).toEqual({
      [`DELETE ${documents}`]: false,
      [`PUT ${documents}`]: true,
      // takes files in place of the documents of the type
      'POST /v2.1/accounts/{accountId}/envelopes': undefined,
    });
    const create = steps.find(({ name }) => name.startsWith('POST'));
    expect(create?.options.documents).toEqual({ type: { type: 'list', element_type: 'file' } });
  });
});

describe('DocuSign "Create envelopes"', () => {
  const convert = ESIGNATURE_PATHS['/v2.1/accounts/{accountId}/envelopes'].POST
    .request_data_converter as (request: object) => object;
  const envelope = { status: 'created', emailSubject: 'Contract', templateId: 't-1' };

  it('sends the files as documents', () => {
    const files = [
      { name: 'a.pdf', mime_type: 'application/pdf', content: 'QQ==' },
      { name: 'b.txt', mime_type: 'text/plain', content: 'Qg==' },
    ];
    expect(convert({ accountId: 'a-1', body: { ...envelope, documents: files } })).toEqual({
      accountId: 'a-1',
      body: {
        ...envelope,
        documents: [
          { documentId: 1, name: 'a.pdf', fileExtension: 'pdf', documentBase64: 'QQ==' },
          { documentId: 2, name: 'b.txt', fileExtension: 'txt', documentBase64: 'Qg==' },
        ],
      },
    });
  });

  it.each([[{}], [{ documents: undefined }], [{ documents: null }]])(
    'sends no documents with %j',
    (documents) => {
      const request = convert({ accountId: 'a-1', body: { ...envelope, ...documents } });
      expect(request).toStrictEqual({ accountId: 'a-1', body: envelope });
    }
  );
});

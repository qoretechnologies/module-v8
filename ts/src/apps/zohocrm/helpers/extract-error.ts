type TZohoCrmError = {
  message?: string;
  data?: Array<{
    code: keyof typeof ZOHO_CRM_ERROR_CODES;
    details?: any;
    message?: string;
  }>;
};

type TZohoCrmMissingFieldsDetails = {
  expected_fields?: Array<{ api_name: string; json_path?: string }>;
  expected_data_type?: string;
  api_name?: string;
};

type TZohoCrmDuplicateDetails = {
  api_name?: string;
  id?: string;
};

const ZOHO_CRM_ERROR_CODES = {
  EXPECTED_FIELD_MISSING: (details: TZohoCrmMissingFieldsDetails) => {
    const fields = Array.isArray(details.expected_fields)
      ? details.expected_fields.map((field) => field?.api_name).filter(Boolean)
      : [];
    return fields.length
      ? `Expected field(s) missing: ${fields.join(', ')}`
      : 'Expected fields are missing';
  },
  MANDATORY_NOT_FOUND: (_details: TZohoCrmMissingFieldsDetails) =>
    'Required field not found. Please provide all mandatory fields.',
  INVALID_DATA: (details: TZohoCrmMissingFieldsDetails) =>
    details.expected_data_type
      ? `Invalid data type. Expected: ${details.expected_data_type}${details.api_name ? ` for field: ${details.api_name}` : ''}`
      : 'Invalid data provided',
  DUPLICATE_DATA: (details: TZohoCrmDuplicateDetails) =>
    details.api_name
      ? `Duplicate value found for field: ${details.api_name}${details.id ? ` (existing record ID: ${details.id})` : ''}`
      : 'Duplicate data found',
  MULTIPLE_OR_MULTI_ERRORS: () => 'Duplicate data found in multiple fields',
  NO_PERMISSION: () =>
    'Permission denied. You do not have sufficient privileges to perform this operation.',
  AUTHORIZATION_FAILED: () => 'Authorization failed. User does not have sufficient privileges.',
  INVALID_MODULE: () => 'The specified module name is invalid or not supported',
  DEPENDENT_FIELD_MISSING: () => 'Required dependent field not found',
  DEPENDENT_MISMATCH: () => 'There is a mismatch in dependent fields',
  RECORD_LOCKED: () => 'The record is locked and cannot be modified',
  LIMIT_EXCEEDED: () => 'Operation limit exceeded. Maximum 100 records per API call.',
  PROCESSING_ERROR: () => 'Error occurred while processing the request',
  INTERNAL_ERROR: () => 'Internal server error. Please contact support.',
  INVALID_REQUEST_METHOD: () => 'Invalid HTTP request method',
  INVALID_URL_PATTERN: () => 'Invalid request URL pattern',
  OAUTH_SCOPE_MISMATCH: () => 'OAuth scope mismatch. Client does not have required scope.',
  WIZARD_CONNECTION_INVALID: () => 'Invalid wizard connection ID',
  DEPENDENT_SERVICE_ERROR: () => 'Error in dependent service integration',
  DUPLICATE_ASSOCIATION: () => 'Record already has an association with the specified record',
} as const;

/** Returns the text of one entry of an answer, or nothing if the entry has neither a code nor a message */
export const getEntryText = (entry: any): string | undefined => {
  // the code comes from the service: a name such as "constructor" is no code of the table
  if (typeof entry?.code === 'string' && Object.hasOwn(ZOHO_CRM_ERROR_CODES, entry.code)) {
    return ZOHO_CRM_ERROR_CODES[entry.code as keyof typeof ZOHO_CRM_ERROR_CODES](
      entry.details ?? {}
    );
  }
  return [entry?.message, entry?.code]
    .filter((value) => ['string', 'number'].includes(typeof value))
    .map(String)
    .find((value) => value);
};

export const extractZohoCrmErrorMessage = (error: TZohoCrmError): string => {
  let parsedError = error;

  if (error.message && typeof error.message === 'string') {
    const trimmedMessage = error.message.trim();
    if (trimmedMessage.startsWith('{') || trimmedMessage.startsWith('[')) {
      try {
        parsedError = JSON.parse(trimmedMessage);
      } catch (e) {}
    }
  }

  if (parsedError.data && Array.isArray(parsedError.data)) {
    const messages = parsedError.data.map(getEntryText).filter(Boolean);
    if (messages.length) {
      return messages.join('\n - ');
    }
  } else if (parsedError !== error) {
    // an answer about the whole request, such as {"code": "INVALID_TOKEN", "message": ..., "status": "error"}
    const text = getEntryText(parsedError);
    if (text) {
      return text;
    }
  }

  // the error itself can have the data of the request, such as its headers: they are never part of the text
  return error.message || 'The request failed';
};

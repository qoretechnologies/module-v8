// Copyright 2026 Qore Technologies, s.r.o.
import { GOOGLE_ADS_API_VERSION, GoogleAdsError } from './constants';

interface GoogleAdsClientConfig {
  token: string;
  developer_token: string;
  customer_id: string;
  login_customer_id?: string;
}

/** A message of the API with the field names of its reference, for example `amount_micros` */
export type GoogleAdsMessage = { [field: string]: unknown };

/** The kinds of resources that the application changes */
type GoogleAdsEntity =
  | 'ad_group'
  | 'ad_group_ad'
  | 'ad_group_criterion'
  | 'bidding_strategy'
  | 'campaign'
  | 'campaign_budget'
  | 'campaign_criterion'
  | 'user_list';

/** One change: a removal has the resource name only */
export type GoogleAdsMutateOperation =
  | { entity: GoogleAdsEntity; operation: 'create' | 'update'; resource: GoogleAdsMessage }
  | { entity: GoogleAdsEntity; operation: 'remove'; resource: string };

interface GoogleAdsMutateResponse {
  mutate_operation_responses?: {
    [result in `${GoogleAdsEntity}_result`]?: { resource_name?: string };
  }[];
}

interface GoogleAdsUploadResponse {
  results?: GoogleAdsMessage[];
  partial_failure_error?: { message?: string };
}

/**
 * The fields that the application reads from the rows of a search
 *
 * A row holds the fields that the query selects. The API gives 64-bit integers, such as IDs, counts and amounts in
 * micros, as strings, and the values of enumerations as their names.
 */
export interface GoogleAdsRow {
  ad_group?: {
    id?: string;
    name?: string;
    status?: string;
    type?: string;
    cpc_bid_micros?: string;
  };
  ad_group_ad?: { ad?: { id?: string; type?: string; final_urls?: string[] }; status?: string };
  ad_group_criterion?: {
    criterion_id?: string;
    cpc_bid_micros?: string;
    keyword?: { text?: string; match_type?: string };
    status?: string;
  };
  bidding_strategy?: { id?: string; name?: string; status?: string; type?: string };
  campaign?: {
    id?: string;
    name?: string;
    status?: string;
    advertising_channel_type?: string;
    bidding_strategy_type?: string;
    start_date_time?: string;
    end_date_time?: string;
    serving_status?: string;
    network_settings?: {
      target_google_search?: boolean;
      target_search_network?: boolean;
      target_content_network?: boolean;
    };
  };
  campaign_budget?: {
    id?: string;
    name?: string;
    status?: string;
    amount_micros?: string;
    delivery_method?: string;
  };
  conversion_action?: {
    id?: string;
    name?: string;
    status?: string;
    type?: string;
    category?: string;
  };
  customer?: { id?: string; descriptive_name?: string; currency_code?: string; time_zone?: string };
  lead_form_submission_data?: {
    id?: string;
    gclid?: string;
    submission_date_time?: string;
    lead_form_submission_fields?: { field_type?: string; field_value?: string }[];
  };
  metrics?: {
    clicks?: string;
    impressions?: string;
    cost_micros?: string;
    conversions?: number;
    conversions_value?: number;
    all_conversions?: number;
    ctr?: number;
    average_cpc?: number;
    average_cpm?: number;
  };
  user_list?: {
    id?: string;
    name?: string;
    description?: string;
    membership_status?: string;
    size_for_display?: string;
    size_for_search?: string;
    type?: string;
  };
}

/** A request that the API refused or did not answer as documented; the actions add what failed */
export class GoogleAdsRequestError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = 'GoogleAdsRequestError';
  }
}

const isMessage = (value: unknown): value is GoogleAdsMessage =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// the API's JSON has the field names in camel case, its reference and its query language have them in snake case
const toJsonName = (name: string): string =>
  name.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());

// the names of the reference that have an underscore before a digit, which the name in the JSON does not show
const FIELD_NAMES: Record<string, string> = {
  googleAnalytics4Settings: 'google_analytics_4_settings',
};

const toFieldName = (name: string): string =>
  FIELD_NAMES[name] ?? name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

/** Returns the value with the names of all fields in it converted */
const renameFields = (value: unknown, rename: (name: string) => string): unknown => {
  if (Array.isArray(value)) {
    return value.map((element) => renameFields(element, rename));
  }
  if (isMessage(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, element]) => [rename(name), renameFields(element, rename)])
    );
  }
  return value;
};

/** Returns the fields that an update changes; the API leaves all others as they are */
const getUpdateMask = (resource: GoogleAdsMessage, path = ''): string[] =>
  Object.entries(resource)
    .filter(([name, value]) => value !== undefined && (path || name !== 'resource_name'))
    .flatMap(([name, value]) =>
      isMessage(value) && Object.keys(value).length
        ? getUpdateMask(value, `${path}${toJsonName(name)}.`)
        : [`${path}${toJsonName(name)}`]
    );

const getMutateOperation = (operation: GoogleAdsMutateOperation): GoogleAdsMessage => {
  if (operation.operation !== 'update') {
    return { [`${operation.entity}_operation`]: { [operation.operation]: operation.resource } };
  }

  const updateMask = getUpdateMask(operation.resource);
  if (!updateMask.length) {
    throw new GoogleAdsError('At least one field to update is required');
  }
  return {
    [`${operation.entity}_operation`]: {
      update: operation.resource,
      update_mask: updateMask.join(','),
    },
  };
};

interface GoogleAdsErrorDetail {
  message?: string;
  error_code?: Record<string, string>;
  location?: { field_path_elements?: { field_name?: string; index?: number }[] };
}

/** Returns the text of an error: for each fault the API's message, its code, and the field that it is about */
const getErrorText = (body: unknown, statusCode: number): string => {
  const error = (
    body as
      | { error?: { message?: string; details?: { errors?: GoogleAdsErrorDetail[] }[] } }
      | undefined
  )?.error;

  const faults = (Array.isArray(error?.details) ? error.details : [])
    .flatMap((detail) => (Array.isArray(detail?.errors) ? detail.errors : []))
    .map((fault) => {
      const code = Object.values(fault.error_code ?? {}).join(', ');
      const field = (fault.location?.field_path_elements ?? [])
        .map(({ field_name, index }) => `${field_name}${index === undefined ? '' : `[${index}]`}`)
        .join('.');
      const place = [code, field].filter(Boolean).join(' at ');
      return `${fault.message ?? 'Unknown error'}${place ? ` (${place})` : ''}`;
    });

  return (
    faults.join('; ') ||
    error?.message ||
    `The Google Ads API answered with HTTP status ${statusCode}`
  );
};

/**
 * A client for one customer account of the Google Ads API
 *
 * The requests are sent over HTTPS with the access token of the connection. Requests, answers and errors have the field
 * names of the API's reference (snake case).
 */
export class GoogleAdsCustomer {
  /** the ID of the account: digits only */
  public readonly customer_id: string;

  private readonly headers: Record<string, string>;

  constructor({ token, developer_token, customer_id, login_customer_id }: GoogleAdsClientConfig) {
    if (!token) {
      throw new GoogleAdsError('Access token is required');
    }

    if (!developer_token) {
      throw new GoogleAdsError('Developer token is required');
    }

    if (!customer_id) {
      throw new GoogleAdsError('Customer ID is required');
    }

    // the ID is a part of the address
    this.customer_id = String(customer_id).replace(/-/g, '');
    if (!/^\d+$/.test(this.customer_id)) {
      throw new GoogleAdsError('Customer ID must consist of digits, with or without hyphens');
    }

    this.headers = {
      Authorization: `Bearer ${token}`,
      'developer-token': developer_token,
      'Content-Type': 'application/json',
      ...(login_customer_id && {
        'login-customer-id': String(login_customer_id).replace(/-/g, ''),
      }),
    };
  }

  /** Sends a request to an address below the API's version, for example `customers/1234567890/googleAds:search` */
  async post<TResponse>(path: string, body?: GoogleAdsMessage): Promise<TResponse> {
    const response = await fetch(
      `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/${path}`,
      {
        method: 'POST',
        headers: this.headers,
        ...(body && { body: JSON.stringify(renameFields(body, toJsonName)) }),
      }
    );

    const text = await response.text();
    let data: unknown;
    try {
      data = renameFields(JSON.parse(text), toFieldName);
    } catch {
      // the text of the answer is not in the error: a proxy's page, for example, says nothing about the request
      data = undefined;
    }

    if (!response.ok) {
      throw new GoogleAdsRequestError(getErrorText(data, response.status), response.status);
    }
    if (!isMessage(data)) {
      throw new GoogleAdsRequestError(
        'The Google Ads API gave an answer that is not a JSON object',
        response.status
      );
    }
    return data as TResponse;
  }

  /** Returns all rows of a query in the Google Ads Query Language; the API gives them in pages of 10,000 rows */
  async query(query: string): Promise<GoogleAdsRow[]> {
    const rows: GoogleAdsRow[] = [];
    let page_token: string | undefined;

    do {
      const page: { results?: GoogleAdsRow[]; next_page_token?: string } = await this.post(
        `customers/${this.customer_id}/googleAds:search`,
        { query, ...(page_token && { page_token }) }
      );
      for (const row of page.results ?? []) {
        rows.push(row);
      }
      if (page_token && page.next_page_token === page_token) {
        throw new GoogleAdsRequestError('The Google Ads API gave the same page token twice', 200);
      }
      page_token = page.next_page_token;
    } while (page_token);

    return rows;
  }

  /** Makes the changes together: if one of them is refused, none is made */
  async mutateResources(operations: GoogleAdsMutateOperation[]): Promise<GoogleAdsMutateResponse> {
    return this.post(`customers/${this.customer_id}/googleAds:mutate`, {
      mutate_operations: operations.map(getMutateOperation),
    });
  }

  async uploadClickConversions(conversions: GoogleAdsMessage[]): Promise<GoogleAdsUploadResponse> {
    return this.upload('uploadClickConversions', { conversions });
  }

  async uploadCallConversions(conversions: GoogleAdsMessage[]): Promise<GoogleAdsUploadResponse> {
    return this.upload('uploadCallConversions', { conversions });
  }

  async uploadConversionAdjustments(
    conversion_adjustments: GoogleAdsMessage[]
  ): Promise<GoogleAdsUploadResponse> {
    return this.upload('uploadConversionAdjustments', { conversion_adjustments });
  }

  // the API refuses an upload without partial failures: a conversion that it does not accept is in the answer then
  private async upload(method: string, body: GoogleAdsMessage): Promise<GoogleAdsUploadResponse> {
    return this.post(`customers/${this.customer_id}:${method}`, { ...body, partial_failure: true });
  }
}

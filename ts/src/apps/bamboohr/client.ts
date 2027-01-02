/**
 * BambooHR API Client
 *
 * Extends QoreApiClient with BambooHR-specific configuration:
 * - OAuth2 Bearer token authentication
 * - Dynamic path formatting with company domain: /{companyDomain}/v1/{path}
 * - Accept header set to application/json
 * - File upload/download support for employee and company files
 *
 * @see https://documentation.bamboohr.com/reference
 */

import { QoreApiClient, BaseRequestOptions } from '../../global/helpers/QoreApiClient';
import { sendWrite } from '../../global/helpers/send-write';
import { BAMBOOHR_APP_NAME, BAMBOOHR_BASE_URL } from './constants';
import { IBambooHRConnectionOptions, TQoreFile } from './types';

export class BambooHRApiClient extends QoreApiClient {
  constructor() {
    super({
      baseUrl: BAMBOOHR_BASE_URL,
      appName: BAMBOOHR_APP_NAME,
    });
  }

  /**
   * BambooHR supports both OAuth2 Bearer token and API key (Basic Auth).
   * When api_key is set via setApiKey(), Basic Auth is used.
   * Otherwise, Bearer token authentication is used.
   * Also sets Accept header to application/json.
   */
  protected buildHeaders(
    token?: string,
    customHeaders?: Record<string, string>
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (this.apiKey) {
      // API key uses Basic Auth with the key as password
      const encoded = Buffer.from(`${this.apiKey}:x`).toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    } else if (token) {
      // OAuth2 Bearer token
      headers.Authorization = `Bearer ${token}`;
    }

    if (customHeaders) {
      Object.assign(headers, customHeaders);
    }

    return headers;
  }

  /**
   * Set API key for Basic Auth authentication.
   * Used for testing and non-OAuth2 access.
   */
  setApiKey(apiKey: string | undefined): void {
    this.apiKey = apiKey;
  }

  private apiKey?: string;

  /**
   * Override get to include company domain in path.
   */
  async get<ResponseType = unknown>(
    path: string,
    options?: BaseRequestOptions
  ): Promise<ResponseType> {
    return super.get<ResponseType>(this.formatPathWithOptions(path, options), options);
  }

  /** Keep the HTTP status and Location even when the creation answer has no body (including Content-Type: application/json). */
  postEmployee(body: unknown, options: BaseRequestOptions) {
    return sendWrite(
      this.getAddress('employees', options),
      {
        method: 'POST',
        headers: this.buildHeaders(options.token, { 'Content-Type': 'application/json' }),
        body: typeof body === 'string' ? body : JSON.stringify(body),
      },
      { allowEmptyOk: true }
    );
  }

  /**
   * Override post to include company domain in path.
   */
  async post<ResponseType = unknown>(
    path: string,
    body?: unknown,
    options?: BaseRequestOptions
  ): Promise<ResponseType> {
    return super.post<ResponseType>(this.formatPathWithOptions(path, options), body, options);
  }

  /**
   * Helper to format path with company domain.
   * Transforms path to include: /{companyDomain}/v1/{path}
   */
  private formatPathWithOptions(path: string, options?: BaseRequestOptions): string {
    const clean = path.trim().replace(/^\/+/, '').replace(/\/+$/, '');
    const companyDomain = options?.connectionOptions?.company_domain;

    if (!companyDomain) {
      return clean;
    }

    // Return the full path including company domain - base class will prepend baseUrl
    return `${companyDomain}/v1/${clean}`;
  }

  /** The whole address of a request that this class sends itself, with the company domain */
  private getAddress(path: string, options?: BaseRequestOptions): string {
    return `${BAMBOOHR_BASE_URL}/${this.formatPathWithOptions(path, options)}`;
  }

  /**
   * BambooHR returns items in 'employees' for most list endpoints.
   */
  protected getDefaultItemsPath(): string {
    return 'employees';
  }

  /**
   * Override delete to include company domain in path.
   */
  async delete<ResponseType = unknown>(
    path: string,
    options?: BaseRequestOptions
  ): Promise<ResponseType> {
    return super.delete<ResponseType>(this.formatPathWithOptions(path, options), options);
  }

  /**
   * Upload a file to BambooHR using multipart/form-data.
   * Used for employee and company file uploads.
   *
   * @param path - API path (e.g., 'employees/123/files' or 'files')
   * @param file - File to upload (TQoreFile format with base64 content)
   * @param formFields - Additional form fields (category, share, etc.)
   * @param options - Request options including token and connection options
   * @returns Response from BambooHR API
   */
  async uploadFile<ResponseType = unknown>(
    path: string,
    file: TQoreFile,
    formFields: Record<string, string>,
    options: BaseRequestOptions
  ): Promise<ResponseType> {
    const headers = this.buildHeaders(options.token);

    // Decode base64 content to Buffer
    const fileBuffer = Buffer.from(file.content, 'base64');

    // Build multipart form data manually
    const boundary = `----BambooHRFormBoundary${Date.now()}`;
    const parts: Buffer[] = [];

    // Add form fields
    for (const [key, value] of Object.entries(formFields)) {
      parts.push(
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
            `${value}\r\n`
        )
      );
    }

    // Add file field and closing boundary
    parts.push(
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
          `Content-Type: ${file.mime_type || 'application/octet-stream'}\r\n\r\n`
      ),
      fileBuffer,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    );

    const body = Buffer.concat(parts);

    const response = await fetch(this.getAddress(path, options), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length.toString(),
      },
      body,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`BambooHR upload failed: ${response.status} ${response.statusText} - ${errorText}`);
    }

    // Return empty object for successful uploads (BambooHR returns 201 with no body)
    // or parse JSON if available
    const text = await response.text();
    if (text) {
      try {
        return JSON.parse(text) as ResponseType;
      } catch {
        return { message: 'File uploaded successfully' } as ResponseType;
      }
    }

    // For 201 responses, return the Location header if available
    const location = response.headers.get('Location');
    if (location) {
      const fileIdMatch = /\/(\d+)$/.exec(location);
      if (fileIdMatch) {
        return { id: fileIdMatch[1], message: 'File uploaded successfully' } as ResponseType;
      }
    }

    return { message: 'File uploaded successfully' } as ResponseType;
  }

  /**
   * Download a file from BambooHR.
   * Returns the file content as base64-encoded string.
   *
   * @param path - API path (e.g., 'employees/123/files/456' or 'files/789')
   * @param options - Request options including token and connection options
   * @returns File content and metadata
   */
  async downloadFile(
    path: string,
    options: BaseRequestOptions
  ): Promise<{ content: string; mime_type: string; name?: string }> {
    const headers = this.buildHeaders(options.token);

    const response = await fetch(this.getAddress(path, options), {
      method: 'GET',
      headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`BambooHR download failed: ${response.status} ${response.statusText} - ${errorText}`);
    }

    // Get content type and filename from headers
    const contentType = response.headers.get('Content-Type') || 'application/octet-stream';
    const contentDisposition = response.headers.get('Content-Disposition');
    let filename: string | undefined;

    if (contentDisposition) {
      const filenameMatch = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(contentDisposition);
      if (filenameMatch) {
        filename = filenameMatch[1].replaceAll(/['"]/g, '');
      }
    }

    // Convert response to base64
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const content = buffer.toString('base64');

    return {
      content,
      mime_type: contentType,
      name: filename,
    };
  }
}

// Export singleton instance
export const bambooHRClient = new BambooHRApiClient();

/**
 * Helper type for extracting connection options from context.
 */
export type TBambooHRClientOptions = {
  token: string;
  connectionOptions: IBambooHRConnectionOptions;
};

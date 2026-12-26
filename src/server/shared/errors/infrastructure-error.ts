export interface InfrastructureErrorOptions {
  service: string;
  endpoint?: string;
  statusCode?: number;
  cause?: unknown;
}

/**
 * Recognized external/infrastructure failure preserving safe metadata and cause.
 */
export class InfrastructureError extends Error {
  readonly service: string;
  readonly endpoint?: string;
  readonly statusCode?: number;

  constructor(message: string, options: InfrastructureErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "InfrastructureError";
    this.service = options.service;
    this.endpoint = options.endpoint;
    this.statusCode = options.statusCode;
  }
}

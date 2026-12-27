import type { UsageProvider } from "@huglead/db";

interface VendorErrorDetails {
  provider: UsageProvider;
  retryable: boolean;
  isCostUnknown?: boolean;
  isFree?: boolean;
  code?: string | null;
  status?: number | null;
  retryAfterSeconds?: number | null;
  cause?: unknown;
}

export class VendorError extends Error {
  public readonly provider: UsageProvider;

  public readonly retryable: boolean;

  public readonly isCostUnknown: boolean;

  public readonly isFree: boolean;

  public readonly code: string | null;

  public readonly status: number | null;

  public readonly retryAfterSeconds: number | null;

  public constructor(message: string, details: VendorErrorDetails) {
    super(message, { cause: details.cause });
    this.name = "VendorError";
    this.provider = details.provider;
    this.retryable = details.retryable;
    this.isCostUnknown = details.isCostUnknown ?? false;
    this.isFree = details.isFree ?? false;
    this.code = details.code ?? null;
    this.status = details.status ?? null;
    this.retryAfterSeconds = details.retryAfterSeconds ?? null;
  }
}

export async function withSecondTry<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (err) {
    if (err instanceof VendorError && err.retryable) {
      return request();
    }

    throw err;
  }
}

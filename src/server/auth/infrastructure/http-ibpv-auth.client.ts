import { z } from "zod";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { Logger } from "../../shared/logging/logger.js";
import type { IbpvAuthResult } from "../models/auth.model.js";
import type { IbpvAuthClient } from "../repositories/ibpv-auth.client.js";

const SID_CLAIM = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid";

const ibpvLoginResponseSchema = z.object({
  status: z.boolean(),
  jwtToken: z.string().nullable().optional(),
});

const ibpvJwtPayloadSchema = z.object({
  exp: z.number(),
  alarmAuth: z.string().optional(),
  [SID_CLAIM]: z.union([z.string(), z.number()]).optional(),
});

const ibpvUsuarioResponseSchema = z.object({
  nome: z.string().trim().min(1).nullable().optional(),
});

export interface HttpIbpvAuthClientOptions {
  baseUrl: string;
  timeoutMs: number;
  logger: Logger;
  fetchFn?: typeof fetch;
  now?: () => number;
}

function decodeJwtPayload(jwtToken: string): unknown | null {
  const parts = jwtToken.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }

  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function fallbackDisplayName(email: string): string {
  const local = email.split("@")[0]?.trim();
  return local && local.length > 0 ? local : "Usuário";
}

/**
 * HTTP adapter for the external `ibpvApi` authenticator.
 * Never exposes the upstream JWT to the browser or logs credentials/tokens.
 */
export class HttpIbpvAuthClient implements IbpvAuthClient {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly baseUrl: string;

  constructor(private readonly options: HttpIbpvAuthClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  async authenticate(email: string, password: string): Promise<IbpvAuthResult> {
    const loginEndpoint = `${this.baseUrl}/Login`;
    const loginResponse = await this.performFetch(loginEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/plain",
      },
      body: JSON.stringify({
        gmail: email,
        senha: password,
      }),
    });

    if (loginResponse.status === 401 || loginResponse.status === 403) {
      return { ok: false, failure: "invalid_credentials" };
    }

    if (!loginResponse.ok) {
      throw new InfrastructureError("ibpvApi login request failed", {
        service: "ibpvApi",
        endpoint: loginEndpoint,
        statusCode: loginResponse.status,
      });
    }

    const rawLoginBody = await this.readJsonSafe(loginResponse, loginEndpoint);
    const parsedLogin = ibpvLoginResponseSchema.safeParse(rawLoginBody);
    if (!parsedLogin.success) {
      throw new InfrastructureError("ibpvApi login response violated schema", {
        service: "ibpvApi",
        endpoint: loginEndpoint,
      });
    }

    if (!parsedLogin.data.status || !parsedLogin.data.jwtToken) {
      return { ok: false, failure: "invalid_credentials" };
    }

    const jwtToken = parsedLogin.data.jwtToken;
    const rawPayload = decodeJwtPayload(jwtToken);
    const parsedPayload = ibpvJwtPayloadSchema.safeParse(rawPayload);
    if (!parsedPayload.success) {
      return { ok: false, failure: "token_expired" };
    }

    const nowSeconds = Math.floor(this.now() / 1000);
    if (parsedPayload.data.exp <= nowSeconds) {
      return { ok: false, failure: "token_expired" };
    }

    if (parsedPayload.data.alarmAuth !== "True") {
      return { ok: false, failure: "alarm_auth_denied" };
    }

    const rawSid = parsedPayload.data[SID_CLAIM];
    const externalId = rawSid !== undefined && String(rawSid).trim() !== ""
      ? String(rawSid).trim()
      : email;

    const name = await this.fetchDisplayName(externalId, jwtToken, email);

    return {
      ok: true,
      identity: {
        externalId,
        email,
        name,
      },
    };
  }

  private async fetchDisplayName(
    externalId: string,
    jwtToken: string,
    email: string
  ): Promise<string> {
    if (externalId === email) {
      return fallbackDisplayName(email);
    }

    const userEndpoint = `${this.baseUrl}/Usuario/${encodeURIComponent(externalId)}`;
    try {
      const response = await this.performFetch(userEndpoint, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${jwtToken}`,
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        this.options.logger.warn({
          operation: "auth.ibpv_profile",
          source: "http-ibpv-auth.client.ts",
          code: "IBPV_PROFILE_UNAVAILABLE",
          context: { statusCode: response.status },
        });
        return fallbackDisplayName(email);
      }

      const body = await this.readJsonSafe(response, userEndpoint);
      const parsed = ibpvUsuarioResponseSchema.safeParse(body);
      if (parsed.success && parsed.data.nome) {
        return parsed.data.nome;
      }

      return fallbackDisplayName(email);
    } catch (error) {
      this.options.logger.warn({
        operation: "auth.ibpv_profile",
        source: "http-ibpv-auth.client.ts",
        code: "IBPV_PROFILE_ERROR",
        error,
      });
      return fallbackDisplayName(email);
    }
  }

  private async performFetch(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      throw new InfrastructureError("ibpvApi network or timeout error", {
        service: "ibpvApi",
        endpoint: url,
        cause: error,
      });
    }

    if (response.status >= 300 && response.status < 400) {
      throw new InfrastructureError("ibpvApi unexpected redirect", {
        service: "ibpvApi",
        endpoint: url,
        statusCode: response.status,
      });
    }

    return response;
  }

  private async readJsonSafe(response: Response, endpoint: string): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      throw new InfrastructureError("ibpvApi returned invalid JSON", {
        service: "ibpvApi",
        endpoint,
        statusCode: response.status,
        cause: error,
      });
    }
  }
}

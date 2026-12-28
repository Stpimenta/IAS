import { z } from "zod";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { Logger } from "../../shared/logging/logger.js";
import type { IbpvAuthResult, IbpvUserAccessResult } from "../models/auth.model.js";
import type { IbpvAuthClient } from "../repositories/ibpv-auth.client.js";
import { JwksJwtVerifier } from "./jwks-jwt-verifier.js";

const SID_CLAIM = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid";

const ibpvLoginResponseSchema = z.object({
  status: z.boolean(),
  jwtToken: z.string().nullable().optional(),
});

const ibpvClaimsSchema = z.object({
  alarmAuth: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  [SID_CLAIM]: z.union([z.string(), z.number()]).optional(),
  sub: z.string().trim().min(1).optional(),
});

const ibpvInternalAccessResponseSchema = z.object({
  id: z.union([z.number(), z.string()]),
  nome: z.string(),
  email: z.string(),
  role: z.string().optional(),
  active: z.boolean(),
  alarmAuth: z.boolean(),
});

export interface HttpIbpvAuthClientOptions {
  baseUrl: string;
  jwksUrl: string;
  issuer: string;
  audience: string;
  serviceKey?: string;
  timeoutMs: number;
  logger: Logger;
  fetchFn?: typeof fetch;
  now?: () => number;
}

function fallbackDisplayName(email: string): string {
  const local = email.split("@")[0]?.trim();
  return local && local.length > 0 ? local : "Usuário";
}

/**
 * HTTP adapter for the external `ibpvApi` authenticator and access verifier.
 * Verifies ES256 JWTs against JWKS and never exposes upstream tokens or service keys.
 */
export class HttpIbpvAuthClient implements IbpvAuthClient {
  private readonly fetchFn: typeof fetch;
  private readonly baseUrl: string;
  private readonly jwtVerifier: JwksJwtVerifier;

  constructor(private readonly options: HttpIbpvAuthClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.jwtVerifier = new JwksJwtVerifier({
      jwksUrl: options.jwksUrl,
      issuer: options.issuer,
      audience: options.audience,
      timeoutMs: options.timeoutMs,
      fetchFn: this.fetchFn,
      now: options.now,
    });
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

    const verification = await this.jwtVerifier.verify(parsedLogin.data.jwtToken);
    if (!verification.ok) {
      return { ok: false, failure: "token_expired" };
    }

    const parsedClaims = ibpvClaimsSchema.safeParse(verification.payload);
    if (!parsedClaims.success) {
      return { ok: false, failure: "token_expired" };
    }

    if (parsedClaims.data.alarmAuth !== "True") {
      return { ok: false, failure: "alarm_auth_denied" };
    }

    const rawSid = parsedClaims.data[SID_CLAIM] ?? parsedClaims.data.sub;
    const externalId =
      rawSid !== undefined && String(rawSid).trim() !== "" ? String(rawSid).trim() : email;

    let name = parsedClaims.data.name;
    if (!name && externalId !== email) {
      const access = await this.checkUserAccess(externalId);
      if (access.status === "allowed" && access.name.trim() !== "") {
        name = access.name.trim();
      } else if (access.status === "revoked") {
        return { ok: false, failure: "alarm_auth_denied" };
      }
    }

    return {
      ok: true,
      identity: {
        externalId,
        email,
        name: name ?? fallbackDisplayName(email),
      },
    };
  }

  async checkUserAccess(externalId: string): Promise<IbpvUserAccessResult> {
    if (!this.options.serviceKey || !/^\d+$/.test(externalId)) {
      return { status: "unavailable" };
    }

    const accessEndpoint = `${this.baseUrl}/internal/users/${encodeURIComponent(externalId)}/access`;
    try {
      const response = await this.performFetch(accessEndpoint, {
        method: "GET",
        headers: {
          "X-Service-Key": this.options.serviceKey,
          Accept: "application/json",
        },
      });

      if (response.status === 404) {
        return { status: "revoked", reason: "user_not_found" };
      }

      if (!response.ok) {
        this.options.logger.warn({
          operation: "auth.ibpv_access_check",
          source: "http-ibpv-auth.client.ts",
          code: "IBPV_ACCESS_CHECK_UNAVAILABLE",
          context: { statusCode: response.status },
        });
        return { status: "unavailable" };
      }

      const body = await this.readJsonSafe(response, accessEndpoint);
      const parsed = ibpvInternalAccessResponseSchema.safeParse(body);
      if (!parsed.success) {
        this.options.logger.warn({
          operation: "auth.ibpv_access_check",
          source: "http-ibpv-auth.client.ts",
          code: "IBPV_ACCESS_CHECK_INVALID_SCHEMA",
        });
        return { status: "unavailable" };
      }

      if (!parsed.data.active) {
        return { status: "revoked", reason: "user_inactive" };
      }

      if (!parsed.data.alarmAuth) {
        return { status: "revoked", reason: "alarm_auth_revoked" };
      }

      return {
        status: "allowed",
        name: parsed.data.nome.trim() || fallbackDisplayName(parsed.data.email),
        email: parsed.data.email.trim().toLowerCase(),
      };
    } catch (error) {
      this.options.logger.warn({
        operation: "auth.ibpv_access_check",
        source: "http-ibpv-auth.client.ts",
        code: "IBPV_ACCESS_CHECK_ERROR",
        error,
      });
      return { status: "unavailable" };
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

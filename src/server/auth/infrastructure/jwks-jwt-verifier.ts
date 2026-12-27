import crypto from "node:crypto";
import { z } from "zod";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";

const ecJwkSchema = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: z.string().min(1),
  y: z.string().min(1),
  kid: z.string().min(1).optional(),
  alg: z.string().optional(),
  use: z.string().optional(),
});

const jwksResponseSchema = z.object({
  keys: z.array(z.unknown()),
});

const jwtHeaderSchema = z.object({
  alg: z.string(),
  typ: z.string().optional(),
  kid: z.string().optional(),
});

const jwtPayloadSchema = z
  .object({
    iss: z.string().optional(),
    aud: z.union([z.string(), z.array(z.string())]).optional(),
    exp: z.number(),
    nbf: z.number().optional(),
  })
  .passthrough();

export type EcJwk = z.infer<typeof ecJwkSchema>;

export type JwtVerificationResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; reason: "expired" | "invalid" };

export interface JwksJwtVerifierOptions {
  jwksUrl: string;
  issuer: string;
  audience: string;
  timeoutMs: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  kidRefreshCooldownMs?: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_KID_REFRESH_COOLDOWN_MS = 10_000;
const CLOCK_SKEW_SECONDS = 60;

function decodeBase64UrlJson(segment: string): unknown | null {
  try {
    const raw = Buffer.from(segment, "base64url").toString("utf8");
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function matchesAudience(
  aud: string | string[] | undefined,
  expectedAudience: string
): boolean {
  if (typeof aud === "string") {
    return aud === expectedAudience;
  }
  if (Array.isArray(aud)) {
    return aud.includes(expectedAudience);
  }
  return false;
}

interface CachedKey {
  kid: string | undefined;
  publicKey: crypto.KeyObject;
}

/**
 * Verifies ES256 (ECDSA P-256) JWTs against a remote JWKS endpoint using Node crypto.
 */
export class JwksJwtVerifier {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly kidRefreshCooldownMs: number;

  private cachedKeys: CachedKey[] = [];
  private cacheFetchedAtMs = 0;
  private lastForcedRefreshAtMs = 0;

  constructor(private readonly options: JwksJwtVerifierOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.kidRefreshCooldownMs =
      options.kidRefreshCooldownMs ?? DEFAULT_KID_REFRESH_COOLDOWN_MS;
  }

  async verify(jwtToken: string): Promise<JwtVerificationResult> {
    const parts = jwtToken.split(".");
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      return { ok: false, reason: "invalid" };
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    const parsedHeader = jwtHeaderSchema.safeParse(decodeBase64UrlJson(headerB64));
    if (!parsedHeader.success || parsedHeader.data.alg !== "ES256") {
      return { ok: false, reason: "invalid" };
    }

    const parsedPayload = jwtPayloadSchema.safeParse(decodeBase64UrlJson(payloadB64));
    if (!parsedPayload.success) {
      return { ok: false, reason: "invalid" };
    }

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "ascii");
    let signatureBytes: Buffer;
    try {
      signatureBytes = Buffer.from(signatureB64, "base64url");
    } catch {
      return { ok: false, reason: "invalid" };
    }

    if (signatureBytes.length === 0) {
      return { ok: false, reason: "invalid" };
    }

    const keys = await this.getKeysForKid(parsedHeader.data.kid);
    if (keys.length === 0) {
      return { ok: false, reason: "invalid" };
    }

    const signatureValid = keys.some((entry) => {
      try {
        return crypto.verify(
          "sha256",
          signingInput,
          {
            key: entry.publicKey,
            dsaEncoding: "ieee-p1363",
          },
          signatureBytes
        );
      } catch {
        return false;
      }
    });

    if (!signatureValid) {
      return { ok: false, reason: "invalid" };
    }

    const payload = parsedPayload.data;
    if (payload.iss !== this.options.issuer) {
      return { ok: false, reason: "invalid" };
    }

    if (!matchesAudience(payload.aud, this.options.audience)) {
      return { ok: false, reason: "invalid" };
    }

    const nowSec = Math.floor(this.now() / 1000);
    if (payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: "expired" };
    }

    if (payload.nbf !== undefined && payload.nbf > nowSec + CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: "invalid" };
    }

    return {
      ok: true,
      payload,
    };
  }

  private async getKeysForKid(kid: string | undefined): Promise<CachedKey[]> {
    const nowMs = this.now();
    const isFresh =
      this.cachedKeys.length > 0 && nowMs - this.cacheFetchedAtMs < this.cacheTtlMs;

    if (!isFresh) {
      await this.refreshJwks(nowMs, false);
    }

    const findMatching = (): CachedKey[] => {
      if (kid) {
        return this.cachedKeys.filter((entry) => entry.kid === kid);
      }
      return this.cachedKeys;
    };

    let matched = findMatching();
    if (matched.length === 0 && kid) {
      const currentMs = this.now();
      if (currentMs - this.lastForcedRefreshAtMs >= this.kidRefreshCooldownMs) {
        await this.refreshJwks(currentMs, true);
        matched = findMatching();
      }
    }

    return matched;
  }

  private async refreshJwks(nowMs: number, forced: boolean): Promise<void> {
    if (forced) {
      this.lastForcedRefreshAtMs = nowMs;
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.options.jwksUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      throw new InfrastructureError("ibpvApi JWKS network or timeout error", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
        cause: error,
      });
    }

    if (response.status >= 300 && response.status < 400) {
      throw new InfrastructureError("ibpvApi JWKS unexpected redirect", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
        statusCode: response.status,
      });
    }

    if (!response.ok) {
      throw new InfrastructureError("ibpvApi JWKS request failed", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
        statusCode: response.status,
      });
    }

    let rawJson: unknown;
    try {
      rawJson = (await response.json()) as unknown;
    } catch (error) {
      throw new InfrastructureError("ibpvApi JWKS returned invalid JSON", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
        statusCode: response.status,
        cause: error,
      });
    }

    const parsedJwks = jwksResponseSchema.safeParse(rawJson);
    if (!parsedJwks.success) {
      throw new InfrastructureError("ibpvApi JWKS violated schema", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
      });
    }

    const nextKeys: CachedKey[] = [];
    for (const candidate of parsedJwks.data.keys) {
      const parsedJwk = ecJwkSchema.safeParse(candidate);
      if (!parsedJwk.success) {
        continue;
      }
      if (parsedJwk.data.use && parsedJwk.data.use !== "sig") {
        continue;
      }
      if (parsedJwk.data.alg && parsedJwk.data.alg !== "ES256") {
        continue;
      }

      try {
        const publicKey = crypto.createPublicKey({
          key: {
            kty: parsedJwk.data.kty,
            crv: parsedJwk.data.crv,
            x: parsedJwk.data.x,
            y: parsedJwk.data.y,
          },
          format: "jwk",
        });
        nextKeys.push({
          kid: parsedJwk.data.kid,
          publicKey,
        });
      } catch {
        // Ignore malformed individual JWK entries
      }
    }

    if (nextKeys.length === 0) {
      throw new InfrastructureError("ibpvApi JWKS contained no valid ES256 keys", {
        service: "ibpvApi",
        endpoint: this.options.jwksUrl,
      });
    }

    this.cachedKeys = nextKeys;
    this.cacheFetchedAtMs = nowMs;
  }
}

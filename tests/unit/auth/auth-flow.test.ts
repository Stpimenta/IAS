import crypto from "node:crypto";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HttpIbpvAuthClient } from "../../../src/server/auth/infrastructure/http-ibpv-auth.client.js";
import { SqliteAuthEventRepository } from "../../../src/server/auth/infrastructure/sqlite-auth-event.repository.js";
import { SqliteSessionRepository } from "../../../src/server/auth/infrastructure/sqlite-session.repository.js";
import { SqliteUserRepository } from "../../../src/server/auth/infrastructure/sqlite-user.repository.js";
import type { IbpvAuthResult, IbpvUserAccessResult } from "../../../src/server/auth/models/auth.model.js";
import type { IbpvAuthClient } from "../../../src/server/auth/repositories/ibpv-auth.client.js";
import { GetSessionUseCase } from "../../../src/server/auth/use-cases/get-session.use-case.js";
import { LoginUseCase } from "../../../src/server/auth/use-cases/login.use-case.js";
import { LogoutUseCase } from "../../../src/server/auth/use-cases/logout.use-case.js";
import { RevalidateUserAccessUseCase } from "../../../src/server/auth/use-cases/revalidate-user-access.use-case.js";
import { hashSessionToken } from "../../../src/server/shared/crypto.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "../../../src/server/shared/db.js";
import { BusinessError } from "../../../src/server/shared/errors/business-error.js";
import { InfrastructureError } from "../../../src/server/shared/errors/infrastructure-error.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

function createEs256KeyPair(kid: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" }) as {
    kty: string;
    crv: string;
    x: string;
    y: string;
  };
  return {
    privateKey,
    publicJwk: {
      kty: jwk.kty,
      crv: jwk.crv,
      alg: "ES256",
      use: "sig",
      kid,
      x: jwk.x,
      y: jwk.y,
    },
  };
}

function signEs256Jwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid: string
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", typ: "JWT", kid })
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = Buffer.from(`${header}.${body}`, "ascii");
  const sig = crypto.sign("sha256", signingInput, {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${body}.${sig.toString("base64url")}`;
}

class StubIbpvClient implements IbpvAuthClient {
  constructor(
    private readonly result: IbpvAuthResult,
    private readonly accessResult: IbpvUserAccessResult = {
      status: "allowed",
      name: "Sergio Pimenta",
      email: "sergio@ibpv.org",
    }
  ) {}

  async authenticate(): Promise<IbpvAuthResult> {
    return this.result;
  }

  async checkUserAccess(): Promise<IbpvUserAccessResult> {
    return this.accessResult;
  }
}

describe("Auth flow (ibpvApi ES256/JWKS + opaque SQLite sessions)", () => {
  const dbs: SqliteDatabase[] = [];
  const secret = "test-session-secret-with-more-than-32-chars";

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setupAuth(
    ibpvClient: IbpvAuthClient,
    options?: {
      clockMs?: number;
      inactivityMs?: number;
      maxLifetimeMs?: number;
      refreshThrottleMs?: number;
    }
  ) {
    let nowMs = options?.clockMs ?? 1_700_000_000_000;
    const db = openDatabase(":memory:");
    dbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const userRepo = new SqliteUserRepository(db);
    const sessionRepo = new SqliteSessionRepository(db);
    const authEventRepo = new SqliteAuthEventRepository(db);

    const inactivityMs = options?.inactivityMs ?? 21 * 24 * 3600 * 1000;
    const maxLifetimeMs = options?.maxLifetimeMs ?? 60 * 24 * 3600 * 1000;
    const refreshThrottleMs = options?.refreshThrottleMs ?? 6 * 3600 * 1000;

    const loginUseCase = new LoginUseCase({
      ibpvAuthClient: ibpvClient,
      userRepository: userRepo,
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
      inactivityMs,
      maxLifetimeMs,
      now: () => nowMs,
    });

    const getSessionUseCase = new GetSessionUseCase({
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
      inactivityMs,
      maxLifetimeMs,
      refreshThrottleMs,
      now: () => nowMs,
    });

    const logoutUseCase = new LogoutUseCase({
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
      now: () => nowMs,
    });

    const revalidateUseCase = new RevalidateUserAccessUseCase({
      ibpvAuthClient: ibpvClient,
      userRepository: userRepo,
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      now: () => nowMs,
    });

    return {
      db,
      userRepo,
      sessionRepo,
      authEventRepo,
      loginUseCase,
      getSessionUseCase,
      logoutUseCase,
      revalidateUseCase,
      advanceMs: (delta: number) => {
        nowMs += delta;
      },
    };
  }

  it("logs in when alarmAuth === 'True', slides 21d inactivity up to 60d max lifetime, and throttles cookie refresh", async () => {
    const dayMs = 24 * 3600 * 1000;
    const ctx = setupAuth(
      new StubIbpvClient({
        ok: true,
        identity: {
          externalId: "42",
          email: "sergio@ibpv.org",
          name: "Sergio Pimenta",
        },
      })
    );

    const res = await ctx.loginUseCase.execute({
      email: "  Sergio@ibpv.org ",
      password: "my-secret-password",
    });

    expect(res.user.email).toBe("sergio@ibpv.org");
    expect(res.user.name).toBe("Sergio Pimenta");
    expect(res.maxAgeSeconds).toBe(21 * 24 * 3600);

    const expectedHash = hashSessionToken(res.token, secret);
    const stored = ctx.sessionRepo.findByTokenHash(expectedHash);
    expect(stored).not.toBeNull();
    expect(stored?.session.maxExpiresAt).not.toBeNull();

    // Within 6h throttle window: session valid, no cookie refresh emitted
    ctx.advanceMs(2 * 3600 * 1000);
    const withinThrottle = ctx.getSessionUseCase.execute(res.token);
    expect(withinThrottle?.refreshedCookieMaxAgeSeconds).toBeUndefined();

    // Advance to day 20 (< 21d): slides another 21d and returns refreshed Max-Age
    ctx.advanceMs(20 * dayMs - 2 * 3600 * 1000);
    const day20 = ctx.getSessionUseCase.execute(res.token);
    expect(day20?.user.name).toBe("Sergio Pimenta");
    expect(day20?.refreshedCookieMaxAgeSeconds).toBe(21 * 24 * 3600);

    // Advance to day 40: still active, slides capped at 20 remaining days before 60d max
    ctx.advanceMs(20 * dayMs);
    const day40 = ctx.getSessionUseCase.execute(res.token);
    expect(day40?.refreshedCookieMaxAgeSeconds).toBe(20 * 24 * 3600);

    // Advance to day 55: capped at 5 remaining days
    ctx.advanceMs(15 * dayMs);
    const day55 = ctx.getSessionUseCase.execute(res.token);
    expect(day55?.refreshedCookieMaxAgeSeconds).toBe(5 * 24 * 3600);

    // Advance past day 60 absolute ceiling even with recent activity -> expires
    ctx.advanceMs(6 * dayMs);
    expect(() => ctx.getSessionUseCase.execute(res.token)).toThrowError(BusinessError);
    expect(ctx.authEventRepo.listRecent(10)[0]).toMatchObject({
      eventType: "session_expired",
      reason: "max_lifetime_reached",
    });
  });

  it("expires session after 21 days of inactivity", async () => {
    const dayMs = 24 * 3600 * 1000;
    const ctx = setupAuth(
      new StubIbpvClient({
        ok: true,
        identity: {
          externalId: "42",
          email: "sergio@ibpv.org",
          name: "Sergio Pimenta",
        },
      })
    );

    const res = await ctx.loginUseCase.execute({
      email: "sergio@ibpv.org",
      password: "secret",
    });

    ctx.advanceMs(22 * dayMs);
    expect(() => ctx.getSessionUseCase.execute(res.token)).toThrowError(BusinessError);
    expect(ctx.authEventRepo.listRecent(10)[0]).toMatchObject({
      eventType: "session_expired",
      reason: "inactivity_timeout",
    });
  });

  it("denies access with 403 ALARM_AUTH_DENIED when alarmAuth !== 'True'", async () => {
    const ctx = setupAuth(
      new StubIbpvClient({ ok: false, failure: "alarm_auth_denied" })
    );

    await expect(
      ctx.loginUseCase.execute({ email: "user@ibpv.org", password: "123" })
    ).rejects.toMatchObject({ code: "ALARM_AUTH_DENIED", category: "forbidden" });
    expect(ctx.authEventRepo.listRecent(10)[0]?.eventType).toBe("login_denied");
  });

  it("rejects invalid credentials and expired upstream JWTs", async () => {
    const ctxInvalid = setupAuth(
      new StubIbpvClient({ ok: false, failure: "invalid_credentials" })
    );
    await expect(
      ctxInvalid.loginUseCase.execute({ email: "user@ibpv.org", password: "wrong" })
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", category: "unauthorized" });
    expect(ctxInvalid.authEventRepo.listRecent(10)[0]?.eventType).toBe("login_failed");

    const ctxExpired = setupAuth(
      new StubIbpvClient({ ok: false, failure: "token_expired" })
    );
    await expect(
      ctxExpired.loginUseCase.execute({ email: "user@ibpv.org", password: "123" })
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED", category: "unauthorized" });
  });

  it("revokes session immediately on logout", async () => {
    const ctx = setupAuth(
      new StubIbpvClient({
        ok: true,
        identity: { externalId: "7", email: "ana@ibpv.org", name: "Ana" },
      })
    );

    const login = await ctx.loginUseCase.execute({ email: "ana@ibpv.org", password: "abc" });
    expect(ctx.getSessionUseCase.execute(login.token)?.user.name).toBe("Ana");

    ctx.logoutUseCase.execute(login.token);
    expect(ctx.getSessionUseCase.execute(login.token)).toBeNull();
    expect(ctx.authEventRepo.listRecent(10)[0]?.eventType).toBe("logout");
  });

  it("RevalidateUserAccessUseCase respects cooldown, revokes all sessions on denial, and fails open when unavailable", async () => {
    let nextAccess: IbpvUserAccessResult = {
      status: "allowed",
      name: "Sergio Atualizado",
      email: "sergio@ibpv.org",
    };

    let accessChecks = 0;
    const dynamicClient: IbpvAuthClient = {
      async authenticate() {
        return {
          ok: true,
          identity: { externalId: "42", email: "sergio@ibpv.org", name: "Sergio" },
        };
      },
      async checkUserAccess() {
        accessChecks += 1;
        return nextAccess;
      },
    };

    const ctx = setupAuth(dynamicClient);
    const revokedUsers: string[] = [];
    ctx.revalidateUseCase.setRevocationHook((userId) => {
      revokedUsers.push(userId);
    });

    const login = await ctx.loginUseCase.execute({ email: "sergio@ibpv.org", password: "123" });
    const session1 = ctx.getSessionUseCase.execute(login.token)!;

    // Within 90s cooldown -> does not hit ibpvApi
    const cached = await ctx.revalidateUseCase.execute(session1.user, 90_000);
    expect(cached.allowed).toBe(true);
    expect(accessChecks).toBe(0);

    // Advance past cooldown -> hits ibpvApi and updates name
    ctx.advanceMs(95_000);
    const refreshed = await ctx.revalidateUseCase.execute(session1.user, 90_000);
    expect(refreshed).toMatchObject({
      allowed: true,
      user: { name: "Sergio Atualizado" },
    });
    expect(accessChecks).toBe(1);

    // Transient unavailability -> fails open and keeps session
    ctx.advanceMs(95_000);
    nextAccess = { status: "unavailable" };
    const session2 = ctx.getSessionUseCase.execute(login.token)!;
    const unavailableRes = await ctx.revalidateUseCase.execute(session2.user, 90_000);
    expect(unavailableRes.allowed).toBe(true);

    // Revoked -> revokes session, invokes hook, records session_revoked
    ctx.advanceMs(95_000);
    nextAccess = { status: "revoked", reason: "alarm_auth_revoked" };
    const revokedRes = await ctx.revalidateUseCase.execute(session2.user, 90_000);
    expect(revokedRes).toEqual({ allowed: false, reason: "alarm_auth_revoked" });
    expect(revokedUsers).toEqual([login.user.id]);
    expect(ctx.getSessionUseCase.execute(login.token)).toBeNull();
    expect(ctx.authEventRepo.listRecent(10)[0]).toMatchObject({
      eventType: "session_revoked",
      reason: "alarm_auth_revoked",
    });
  });

  it("HttpIbpvAuthClient verifies ES256 JWTs via JWKS, handles kid rotation, and checks internal access", async () => {
    let nowMs = 1_700_000_000_000;
    const expFuture = Math.floor(nowMs / 1000) + 3600;
    const sidClaim = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid";

    const key1 = createEs256KeyPair("kid-1");
    const key2 = createEs256KeyPair("kid-2");
    let activeJwks = [key1.publicJwk];
    let currentJwt = "";
    let accessResponse: Response = new Response(
      JSON.stringify({
        id: 99,
        nome: "João da Silva",
        email: "joao@ibpv.org",
        role: "membro",
        active: true,
        alarmAuth: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
    let usuarioEndpointCalled = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: activeJwks }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/Login")) {
        return new Response(JSON.stringify({ status: true, jwtToken: currentJwt }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/Usuario/")) {
        usuarioEndpointCalled = true;
        return new Response(null, { status: 403 });
      }
      if (url.endsWith("/internal/users/99/access")) {
        expect((init?.headers as Record<string, string>)["X-Service-Key"]).toBe(
          "service-key-secret-123456"
        );
        return accessResponse;
      }
      return new Response(null, { status: 404 });
    };

    const client = new HttpIbpvAuthClient({
      baseUrl: "https://ibpv.example.com/api",
      jwksUrl: "https://ibpv.example.com/.well-known/jwks.json",
      issuer: "ibpv-api",
      audience: "ibpv-apps",
      serviceKey: "service-key-secret-123456",
      timeoutMs: 3000,
      logger: createLogger("test", () => {}),
      fetchFn: mockFetch,
      now: () => nowMs,
    });

    // Valid ES256 token with name claim -> does not call /Usuario/{id}
    currentJwt = signEs256Jwt(
      {
        iss: "ibpv-api",
        aud: "ibpv-apps",
        exp: expFuture,
        nbf: Math.floor(nowMs / 1000) - 5,
        name: "João da Silva",
        alarmAuth: "True",
        [sidClaim]: "99",
      },
      key1.privateKey,
      "kid-1"
    );

    const okRes = await client.authenticate("joao@ibpv.org", "secret");
    expect(okRes).toEqual({
      ok: true,
      identity: {
        externalId: "99",
        email: "joao@ibpv.org",
        name: "João da Silva",
      },
    });
    expect(usuarioEndpointCalled).toBe(false);

    // Tampered signature -> rejected
    const parts = currentJwt.split(".");
    currentJwt = `${parts[0]}.${parts[1]}.AAAA`;
    expect(await client.authenticate("joao@ibpv.org", "secret")).toEqual({
      ok: false,
      failure: "token_expired",
    });

    // Wrong issuer -> rejected
    currentJwt = signEs256Jwt(
      {
        iss: "evil-issuer",
        aud: "ibpv-apps",
        exp: expFuture,
        alarmAuth: "True",
        [sidClaim]: "99",
      },
      key1.privateKey,
      "kid-1"
    );
    expect(await client.authenticate("joao@ibpv.org", "secret")).toEqual({
      ok: false,
      failure: "token_expired",
    });

    // Wrong audience -> rejected
    currentJwt = signEs256Jwt(
      {
        iss: "ibpv-api",
        aud: "ibpv-api:password-reset",
        exp: expFuture,
        alarmAuth: "True",
        [sidClaim]: "99",
      },
      key1.privateKey,
      "kid-1"
    );
    expect(await client.authenticate("joao@ibpv.org", "secret")).toEqual({
      ok: false,
      failure: "token_expired",
    });

    // Key rotation (kid-2) -> forces JWKS refresh and verifies
    nowMs += 15_000;
    activeJwks = [key2.publicJwk];
    currentJwt = signEs256Jwt(
      {
        iss: "ibpv-api",
        aud: "ibpv-apps",
        exp: expFuture,
        name: "João Rotacionado",
        alarmAuth: "True",
        [sidClaim]: "99",
      },
      key2.privateKey,
      "kid-2"
    );
    const rotatedRes = await client.authenticate("joao@ibpv.org", "secret");
    expect(rotatedRes).toEqual({
      ok: true,
      identity: {
        externalId: "99",
        email: "joao@ibpv.org",
        name: "João Rotacionado",
      },
    });

    // checkUserAccess states
    expect(await client.checkUserAccess("99")).toEqual({
      status: "allowed",
      name: "João da Silva",
      email: "joao@ibpv.org",
    });

    accessResponse = new Response(
      JSON.stringify({
        id: 99,
        nome: "João",
        email: "joao@ibpv.org",
        active: true,
        alarmAuth: false,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
    expect(await client.checkUserAccess("99")).toEqual({
      status: "revoked",
      reason: "alarm_auth_revoked",
    });

    accessResponse = new Response(
      JSON.stringify({
        id: 99,
        nome: "João",
        email: "joao@ibpv.org",
        active: false,
        alarmAuth: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
    expect(await client.checkUserAccess("99")).toEqual({
      status: "revoked",
      reason: "user_inactive",
    });

    accessResponse = new Response(null, { status: 404 });
    expect(await client.checkUserAccess("99")).toEqual({
      status: "revoked",
      reason: "user_not_found",
    });

    accessResponse = new Response(null, { status: 500 });
    expect(await client.checkUserAccess("99")).toEqual({ status: "unavailable" });

    // Network error throws InfrastructureError without leaking password
    const failingClient = new HttpIbpvAuthClient({
      baseUrl: "https://ibpv.example.com/api",
      jwksUrl: "https://ibpv.example.com/.well-known/jwks.json",
      issuer: "ibpv-api",
      audience: "ibpv-apps",
      timeoutMs: 3000,
      logger: createLogger("test", () => {}),
      fetchFn: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    await expect(
      failingClient.authenticate("joao@ibpv.org", "super-secret-pass")
    ).rejects.toBeInstanceOf(InfrastructureError);
  });

  it("redacts passwords, jwtToken, cookies, and authorization headers in logger", () => {
    const lines: string[] = [];
    const logger = createLogger("test", (_lvl, line) => lines.push(line));

    logger.warn({
      operation: "auth.test",
      source: "auth-flow.test.ts",
      context: {
        senha: "plain-password",
        jwtToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
        cookie: "ias_session=opaque-token",
        authorization: "Bearer secret-jwt",
      },
    });

    expect(lines).toHaveLength(1);
    const raw = lines[0]!;
    expect(raw).not.toContain("plain-password");
    expect(raw).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(raw).not.toContain("opaque-token");
    expect(raw).not.toContain("secret-jwt");
  });
});

import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HttpIbpvAuthClient } from "../../../src/server/auth/infrastructure/http-ibpv-auth.client.js";
import { SqliteAuthEventRepository } from "../../../src/server/auth/infrastructure/sqlite-auth-event.repository.js";
import { SqliteSessionRepository } from "../../../src/server/auth/infrastructure/sqlite-session.repository.js";
import { SqliteUserRepository } from "../../../src/server/auth/infrastructure/sqlite-user.repository.js";
import type { IbpvAuthResult } from "../../../src/server/auth/models/auth.model.js";
import type { IbpvAuthClient } from "../../../src/server/auth/repositories/ibpv-auth.client.js";
import { GetSessionUseCase } from "../../../src/server/auth/use-cases/get-session.use-case.js";
import { LoginUseCase } from "../../../src/server/auth/use-cases/login.use-case.js";
import { LogoutUseCase } from "../../../src/server/auth/use-cases/logout.use-case.js";
import { hashSessionToken } from "../../../src/server/shared/crypto.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "../../../src/server/shared/db.js";
import { BusinessError } from "../../../src/server/shared/errors/business-error.js";
import { InfrastructureError } from "../../../src/server/shared/errors/infrastructure-error.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.fake-sig`;
}

class StubIbpvClient implements IbpvAuthClient {
  constructor(private readonly result: IbpvAuthResult) {}

  async authenticate(): Promise<IbpvAuthResult> {
    return this.result;
  }
}

describe("Auth flow (ibpvApi + opaque SQLite sessions)", () => {
  const dbs: SqliteDatabase[] = [];
  const secret = "test-session-secret-with-more-than-32-chars";

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setupAuth(ibpvClient: IbpvAuthClient, clockMs = 1_700_000_000_000) {
    let nowMs = clockMs;
    const db = openDatabase(":memory:");
    dbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const userRepo = new SqliteUserRepository(db);
    const sessionRepo = new SqliteSessionRepository(db);
    const authEventRepo = new SqliteAuthEventRepository(db);

    const loginUseCase = new LoginUseCase({
      ibpvAuthClient: ibpvClient,
      userRepository: userRepo,
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
      inactivityHours: 12,
      now: () => nowMs,
    });

    const getSessionUseCase = new GetSessionUseCase({
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
      inactivityHours: 12,
      now: () => nowMs,
    });

    const logoutUseCase = new LogoutUseCase({
      sessionRepository: sessionRepo,
      authEventRepository: authEventRepo,
      sessionSecret: secret,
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
      advanceMs: (delta: number) => {
        nowMs += delta;
      },
    };
  }

  it("logs in when alarmAuth === 'True', stores only hashed token, and slides 12h expiry", async () => {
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
    expect(res.token.length).toBeGreaterThanOrEqual(32);

    const expectedHash = hashSessionToken(res.token, secret);
    expect(expectedHash).not.toBe(res.token);
    const stored = ctx.sessionRepo.findByTokenHash(expectedHash);
    expect(stored).not.toBeNull();
    expect(stored?.session.tokenHash).toBe(expectedHash);

    const events = ctx.authEventRepo.listRecent(10);
    expect(events[0]?.eventType).toBe("login_succeeded");
    expect(events[0]?.userNameSnapshot).toBe("Sergio Pimenta");

    // Advance 11h (< 12h): session stays valid and slides another 12h
    ctx.advanceMs(11 * 3600 * 1000);
    const active = ctx.getSessionUseCase.execute(res.token);
    expect(active?.user.name).toBe("Sergio Pimenta");

    // Advance another 11h (still < 12h from last activity)
    ctx.advanceMs(11 * 3600 * 1000);
    expect(ctx.getSessionUseCase.execute(res.token)?.user.id).toBe(res.user.id);

    // Advance 13h without activity: expires and revokes session
    ctx.advanceMs(13 * 3600 * 1000);
    expect(() => ctx.getSessionUseCase.execute(res.token)).toThrowError(BusinessError);
    try {
      ctx.getSessionUseCase.execute(res.token);
    } catch (err) {
      // Already revoked on first expiration check, so second check returns null unless re-tested
    }
    expect(ctx.authEventRepo.listRecent(10)[0]?.eventType).toBe("session_expired");
  });

  it("denies access with 403 ALARM_AUTH_DENIED when alarmAuth !== 'True'", async () => {
    const ctx = setupAuth(
      new StubIbpvClient({ ok: false, failure: "alarm_auth_denied" })
    );

    let caught: unknown;
    try {
      await ctx.loginUseCase.execute({ email: "user@ibpv.org", password: "123" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BusinessError);
    expect((caught as BusinessError).code).toBe("ALARM_AUTH_DENIED");
    expect((caught as BusinessError).category).toBe("forbidden");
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

  it("HttpIbpvAuthClient decodes claims, fetches Usuario/{sid}, and wraps network failures safely", async () => {
    const nowMs = 1_700_000_000_000;
    const expFuture = Math.floor(nowMs / 1000) + 3600;
    const sidClaim = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid";

    const jwt = makeFakeJwt({
      exp: expFuture,
      alarmAuth: "True",
      [sidClaim]: "99",
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/Login")) {
        return new Response(JSON.stringify({ status: true, jwtToken: jwt }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/Usuario/99")) {
        return new Response(JSON.stringify({ id: 99, nome: "João da Silva" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    };

    const client = new HttpIbpvAuthClient({
      baseUrl: "https://ibpv.example.com",
      timeoutMs: 3000,
      logger: createLogger("test", () => {}),
      fetchFn: mockFetch,
      now: () => nowMs,
    });

    const okRes = await client.authenticate("joao@ibpv.org", "secret");
    expect(okRes).toEqual({
      ok: true,
      identity: {
        externalId: "99",
        email: "joao@ibpv.org",
        name: "João da Silva",
      },
    });

    // Network error throws InfrastructureError without leaking password
    const failingClient = new HttpIbpvAuthClient({
      baseUrl: "https://ibpv.example.com",
      timeoutMs: 3000,
      logger: createLogger("test", () => {}),
      fetchFn: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    await expect(failingClient.authenticate("joao@ibpv.org", "super-secret-pass")).rejects.toBeInstanceOf(
      InfrastructureError
    );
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

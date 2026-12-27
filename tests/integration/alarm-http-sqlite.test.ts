import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MqttGateway, MqttIncomingMessage } from "../../src/server/alarm/repositories/mqtt-gateway.js";
import type { IbpvAuthResult, IbpvUserAccessResult } from "../../src/server/auth/models/auth.model.js";
import type { IbpvAuthClient } from "../../src/server/auth/repositories/ibpv-auth.client.js";
import type {
  PushDeliveryOutcome,
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../../src/server/push/models/push.model.js";
import type { PushGateway } from "../../src/server/push/repositories/push-gateway.js";
import { createServerApp } from "../../src/server/index.js";
import { loadConfig } from "../../src/server/shared/config.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "../../src/server/shared/db.js";
import { createLogger } from "../../src/server/shared/logging/logger.js";

class IntegrationFakeMqttGateway implements MqttGateway {
  connected = true;
  pulseCalls: number[] = [];
  stateRequests = 0;
  private listeners = new Set<(msg: MqttIncomingMessage) => void>();

  connect(): void {
    this.connected = true;
  }
  async disconnect(): Promise<void> {
    this.connected = false;
  }
  publishPulse(durationMs: number): void {
    this.pulseCalls.push(durationMs);
  }
  publishStateRequest(): void {
    this.stateRequests += 1;
  }
  isConnected(): boolean {
    return this.connected;
  }
  onMessage(listener: (msg: MqttIncomingMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onConnectionChange(): () => void {
    return () => {};
  }
  emit(payload: string): void {
    for (const listener of this.listeners) {
      listener({ payload, retain: false });
    }
  }
}

class IntegrationFakeIbpvClient implements IbpvAuthClient {
  nextResult: IbpvAuthResult = {
    ok: true,
    identity: {
      externalId: "101",
      email: "sergio@ibpv.org",
      name: "Sergio Pimenta",
    },
  };

  nextAccessResult: IbpvUserAccessResult = {
    status: "allowed",
    name: "Sergio Pimenta",
    email: "sergio@ibpv.org",
  };

  async authenticate(): Promise<IbpvAuthResult> {
    return this.nextResult;
  }

  async checkUserAccess(): Promise<IbpvUserAccessResult> {
    return this.nextAccessResult;
  }
}

class IntegrationFakePushGateway implements PushGateway {
  publicKey = "test-vapid-public-key";
  sent: Array<{ endpoint: string; payload: PushNotificationPayload }> = [];

  isEnabled(): boolean {
    return true;
  }

  getPublicKey(): string | null {
    return this.publicKey;
  }

  async send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload
  ): Promise<PushDeliveryOutcome> {
    this.sent.push({ endpoint: subscription.endpoint, payload });
    return "sent";
  }
}

function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error("Missing Set-Cookie header");
  }
  const cookiePair = setCookieHeader.split(";")[0];
  if (!cookiePair) {
    throw new Error("Invalid Set-Cookie header");
  }
  return cookiePair;
}

describe("HTTP + SQLite + SSE integration (with ibpvApi auth)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it("protects alarm/debug routes with 401, authenticates via ibpvApi, records real user, and revokes on logout", async () => {
    const db: SqliteDatabase = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    const config = loadConfig({
      NODE_ENV: "test",
      COMMAND_COOLDOWN_MS: "0",
      COMMAND_TIMEOUT_MS: "2000",
    });
    const logger = createLogger("test", () => {});
    const mqtt = new IntegrationFakeMqttGateway();
    const ibpv = new IntegrationFakeIbpvClient();

    const { app, alarmModule } = createServerApp({
      config,
      db,
      logger,
      mqttGateway: mqtt,
      ibpvAuthClient: ibpv,
    });
    alarmModule.start();

    cleanups.push(async () => {
      await alarmModule.stop();
      db.close();
    });

    // Public /api/health works without auth
    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);

    // Protected routes reject unauthenticated requests with 401
    expect((await app.request("/api/alarm/status")).status).toBe(401);
    expect((await app.request("/api/alarm/arm", { method: "POST" })).status).toBe(401);
    expect((await app.request("/api/history")).status).toBe(401);
    expect((await app.request("/api/events")).status).toBe(401);
    expect((await app.request("/api/debug/logs")).status).toBe(401);
    expect((await app.request("/api/debug/esp-probe", { method: "POST" })).status).toBe(401);

    // Session check before login
    const unauthSessionRes = await app.request("/api/auth/session");
    expect(unauthSessionRes.status).toBe(200);
    expect(await unauthSessionRes.json()).toEqual({ authenticated: false, user: null });

    // Login with valid IBPV account
    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    expect(loginRes.status).toBe(200);
    expect(await loginRes.json()).toMatchObject({
      authenticated: true,
      user: {
        email: "sergio@ibpv.org",
        name: "Sergio Pimenta",
      },
    });
    const setCookie = loginRes.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    const cookieHeader = extractSessionCookie(setCookie);

    // Authenticated session check
    const authSessionRes = await app.request("/api/auth/session", {
      headers: { Cookie: cookieHeader },
    });
    expect(authSessionRes.status).toBe(200);
    expect(await authSessionRes.json()).toMatchObject({
      authenticated: true,
      user: { name: "Sergio Pimenta" },
    });

    // Initially offline/unknown -> arm returns 409 conflict
    const blockedRes = await app.request("/api/alarm/arm", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(blockedRes.status).toBe(409);

    // Sync initial state FALSE
    mqtt.emit("FALSE");

    // Arm via POST /api/alarm/arm as authenticated user
    const armRes = await app.request("/api/alarm/arm", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(armRes.status).toBe(202);
    const armBody = (await armRes.json()) as { commandId: string; status: string };
    expect(armBody.status).toBe("enqueued");

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(mqtt.pulseCalls).toEqual([1000]);

    mqtt.emit("ALARM_ON");
    await new Promise((resolve) => setTimeout(resolve, 15));

    const statusRes = await app.request("/api/alarm/status", {
      headers: { Cookie: cookieHeader },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({
      state: "armed",
      espOnline: true,
      lastOrigin: "web",
    });

    const historyRes = await app.request("/api/history?limit=10&offset=0", {
      headers: { Cookie: cookieHeader },
    });
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      items: Array<{
        eventType: string;
        origin: string;
        commandId: string | null;
        userNameSnapshot: string | null;
      }>;
      total: number;
    };
    expect(historyBody.items).toHaveLength(1);
    expect(historyBody.items[0]).toMatchObject({
      eventType: "armed",
      origin: "web",
      commandId: armBody.commandId,
      userNameSnapshot: "Sergio Pimenta",
    });

    // Debug diagnostics returns queue commandLogs, systemEvents, and authEvents
    const debugRes = await app.request("/api/debug/logs", {
      headers: { Cookie: cookieHeader },
    });
    expect(debugRes.status).toBe(200);
    const debugBody = (await debugRes.json()) as {
      commandLogs: Array<{ id: string; status: string; userNameSnapshot: string | null }>;
      systemEvents: Array<{ eventType: string }>;
      authEvents: Array<{ eventType: string; userNameSnapshot: string | null }>;
    };
    expect(debugBody.commandLogs[0]).toMatchObject({
      id: armBody.commandId,
      status: "confirmed",
      userNameSnapshot: "Sergio Pimenta",
    });
    expect(debugBody.systemEvents.map((e) => e.eventType)).toContain("esp_online");
    expect(debugBody.authEvents[0]).toMatchObject({
      eventType: "login_succeeded",
      userNameSnapshot: "Sergio Pimenta",
    });

    // ESP probe endpoint sends STATE and returns response
    const probePromise = app.request("/api/debug/esp-probe", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mqtt.stateRequests).toBeGreaterThanOrEqual(1);
    mqtt.emit("TRUE");
    const probeRes = await probePromise;
    expect(probeRes.status).toBe(200);
    expect(await probeRes.json()).toMatchObject({
      ok: true,
      state: "armed",
      reason: null,
    });

    // Invalid history query -> 400 validation error
    const badHistoryRes = await app.request("/api/history?limit=999", {
      headers: { Cookie: cookieHeader },
    });
    expect(badHistoryRes.status).toBe(400);

    // Authenticated SSE endpoint emits initial status event
    const controller = new AbortController();
    const sseRes = await app.request("/api/events", {
      headers: { Cookie: cookieHeader },
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const chunkText = new TextDecoder().decode(firstChunk.value);
    expect(chunkText).toContain("event: status");
    expect(chunkText).toContain('"state":"armed"');
    controller.abort();
    await reader.cancel().catch(() => {});

    // Logout revokes session and blocks subsequent requests with 401
    const logoutRes = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(logoutRes.status).toBe(200);
    expect(
      (await app.request("/api/alarm/status", { headers: { Cookie: cookieHeader } })).status
    ).toBe(401);
  });

  it("paginates /api/history with limit, offset, and total without duplicates", async () => {
    const db: SqliteDatabase = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    const config = loadConfig({
      NODE_ENV: "test",
      COMMAND_COOLDOWN_MS: "0",
      COMMAND_TIMEOUT_MS: "2000",
    });
    const logger = createLogger("test", () => {});
    const mqtt = new IntegrationFakeMqttGateway();
    const ibpv = new IntegrationFakeIbpvClient();

    const { app, alarmModule } = createServerApp({
      config,
      db,
      logger,
      mqttGateway: mqtt,
      ibpvAuthClient: ibpv,
    });
    alarmModule.start();

    cleanups.push(async () => {
      await alarmModule.stop();
      db.close();
    });

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    const cookieHeader = extractSessionCookie(loginRes.headers.get("set-cookie"));

    // Generate 5 state changes directly via physical ESP transitions
    mqtt.emit("FALSE");
    mqtt.emit("ALARM_ON");
    mqtt.emit("ALARM_OFF");
    mqtt.emit("ALARM_ON");
    mqtt.emit("ALARM_OFF");
    mqtt.emit("ALARM_ON");

    const page1Res = await app.request("/api/history?limit=2&offset=0", {
      headers: { Cookie: cookieHeader },
    });
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: number; eventType: string }>;
      total: number;
    };
    expect(page1.total).toBe(5);
    expect(page1.items).toHaveLength(2);

    const page2Res = await app.request("/api/history?limit=2&offset=2", {
      headers: { Cookie: cookieHeader },
    });
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      items: Array<{ id: number; eventType: string }>;
      total: number;
    };
    expect(page2.total).toBe(5);
    expect(page2.items).toHaveLength(2);

    const page3Res = await app.request("/api/history?limit=2&offset=4", {
      headers: { Cookie: cookieHeader },
    });
    expect(page3Res.status).toBe(200);
    const page3 = (await page3Res.json()) as {
      items: Array<{ id: number; eventType: string }>;
      total: number;
    };
    expect(page3.items).toHaveLength(1);

    const allIds = [...page1.items, ...page2.items, ...page3.items].map((item) => item.id);
    expect(new Set(allIds).size).toBe(5);
    expect(allIds).toEqual([...allIds].sort((a, b) => b - a));
  });

  it("protects /api/push/* with 401, manages 3 preference toggles, and schedules/dispatches disarm reminders", async () => {
    const db: SqliteDatabase = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    const config = loadConfig({
      NODE_ENV: "test",
      COMMAND_COOLDOWN_MS: "0",
      COMMAND_TIMEOUT_MS: "2000",
    });
    const logger = createLogger("test", () => {});
    const mqtt = new IntegrationFakeMqttGateway();
    const ibpv = new IntegrationFakeIbpvClient();
    const pushGateway = new IntegrationFakePushGateway();

    let nowMs = Date.parse("2026-12-26T22:00:00.000Z");

    const { app, alarmModule, pushModule } = createServerApp({
      config,
      db,
      logger,
      mqttGateway: mqtt,
      ibpvAuthClient: ibpv,
      pushGateway,
      now: () => nowMs,
    });
    alarmModule.start();

    cleanups.push(async () => {
      pushModule.stop();
      await alarmModule.stop();
      db.close();
    });

    expect((await app.request("/api/push/config")).status).toBe(401);
    expect((await app.request("/api/push/test", { method: "POST" })).status).toBe(401);
    expect((await app.request("/api/push/disarm-reminder", { method: "POST" })).status).toBe(401);

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    const cookieHeader = extractSessionCookie(loginRes.headers.get("set-cookie"));

    const configRes = await app.request("/api/push/config", {
      headers: { Cookie: cookieHeader },
    });
    expect(configRes.status).toBe(200);
    expect(await configRes.json()).toEqual({
      enabled: true,
      publicKey: "test-vapid-public-key",
      hasUserSubscription: false,
    });

    const endpoint = "https://fcm.googleapis.com/fcm/send/device-123";
    const subRes = await app.request("/api/push/subscriptions", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpoint,
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXRs",
          auth: "tBHItJI5svbpC7-H2zQ",
        },
        deviceLabel: "Chrome · Android",
      }),
    });
    expect(subRes.status).toBe(201);
    expect(await subRes.json()).toMatchObject({
      preferences: {
        notifyDisarm: true,
        notifyEvents: false,
        notifyAll: false,
      },
    });

    // Enable Events toggle so arm/disarm notifications are sent
    const prefRes = await app.request("/api/push/subscriptions/preferences", {
      method: "PATCH",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpoint,
        notifyDisarm: true,
        notifyEvents: true,
        notifyAll: false,
      }),
    });
    expect(prefRes.status).toBe(200);
    expect(await prefRes.json()).toEqual({
      subscribed: true,
      preferences: {
        notifyDisarm: true,
        notifyEvents: true,
        notifyAll: false,
      },
    });

    const checkRes = await app.request("/api/push/subscriptions/check", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ endpoint }),
    });
    expect(checkRes.status).toBe(200);
    expect(await checkRes.json()).toMatchObject({
      subscribed: true,
      preferences: {
        notifyDisarm: true,
        notifyEvents: true,
        notifyAll: false,
      },
    });

    const testRes = await app.request("/api/push/test", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ endpoint }),
    });
    expect(testRes.status).toBe(200);
    expect(await testRes.json()).toEqual({ sent: 1, failed: 0, removed: 0 });
    expect(pushGateway.sent).toHaveLength(1);

    // Sync armed state, then disarm via web API
    mqtt.emit("TRUE");

    // Scheduling disarm reminder while armed returns 409
    const armedReminderRes = await app.request("/api/push/disarm-reminder", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ delayMinutes: 5 }),
    });
    expect(armedReminderRes.status).toBe(409);

    const disarmRes = await app.request("/api/alarm/disarm", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(disarmRes.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 15));
    mqtt.emit("ALARM_OFF");
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(pushGateway.sent).toHaveLength(2);
    expect(pushGateway.sent[1]?.payload).toMatchObject({
      title: "Alarme Desligado",
      body: "Sergio Pimenta desativou o alarme",
    });

    // User schedules 5 min reminder after disarming
    const scheduleRes = await app.request("/api/push/disarm-reminder", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ delayMinutes: 5 }),
    });
    expect(scheduleRes.status).toBe(200);

    // Advance clock 5 minutes and process due reminders
    nowMs += 5 * 60_000;
    await pushModule.processDueDisarmReminder();
    expect(pushGateway.sent).toHaveLength(3);
    expect(pushGateway.sent[2]?.payload).toMatchObject({
      title: "Alarme ainda desarmado",
    });

    // Toggling notifyDisarm=false unsubscribes the device completely
    const disableRes = await app.request("/api/push/subscriptions/preferences", {
      method: "PATCH",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpoint,
        notifyDisarm: false,
        notifyEvents: true,
        notifyAll: false,
      }),
    });
    expect(disableRes.status).toBe(200);
    expect(await disableRes.json()).toEqual({ subscribed: false, preferences: null });
  });

  it("slides session cookie after throttle, revokes access + SSE + push on denial, and rate-limits login", async () => {
    const db: SqliteDatabase = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    let nowMs = Date.parse("2026-12-26T22:00:00.000Z");
    const config = loadConfig({
      NODE_ENV: "test",
      COMMAND_COOLDOWN_MS: "0",
      COMMAND_TIMEOUT_MS: "2000",
      SESSION_INACTIVITY_DAYS: "21",
      SESSION_MAX_LIFETIME_DAYS: "60",
      SESSION_REFRESH_THROTTLE_MINUTES: "360",
      ACCESS_REVALIDATE_COOLDOWN_SECONDS: "60",
      PUSH_REVALIDATE_MAX_AGE_HOURS: "6",
    });
    const logger = createLogger("test", () => {});
    const mqtt = new IntegrationFakeMqttGateway();
    const ibpv = new IntegrationFakeIbpvClient();
    const pushGateway = new IntegrationFakePushGateway();

    const { app, alarmModule, pushModule } = createServerApp({
      config,
      db,
      logger,
      mqttGateway: mqtt,
      ibpvAuthClient: ibpv,
      pushGateway,
      now: () => nowMs,
    });
    alarmModule.start();

    cleanups.push(async () => {
      pushModule.stop();
      await alarmModule.stop();
      db.close();
    });

    mqtt.emit("FALSE");

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    expect(loginRes.status).toBe(200);
    const cookieHeader = extractSessionCookie(loginRes.headers.get("set-cookie"));

    // Register push subscription for user
    const subRes = await app.request("/api/push/subscriptions", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpoint: "https://fcm.googleapis.com/fcm/send/device-revoke-test",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXRs",
          auth: "tBHItJI5svbpC7-H2zQ",
        },
        deviceLabel: "iPhone",
      }),
    });
    expect(subRes.status).toBe(201);
    await app.request("/api/push/subscriptions/preferences", {
      method: "PATCH",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        endpoint: "https://fcm.googleapis.com/fcm/send/device-revoke-test",
        notifyDisarm: true,
        notifyEvents: true,
        notifyAll: false,
      }),
    });

    // Immediate session check -> does not re-set cookie inside 6h throttle
    const sessionEarly = await app.request("/api/auth/session", {
      headers: { Cookie: cookieHeader },
    });
    expect(sessionEarly.status).toBe(200);
    expect(sessionEarly.headers.get("set-cookie")).toBeNull();

    // Advance 7h -> refreshes cookie Max-Age
    nowMs += 7 * 3600 * 1000;
    const sessionRefreshed = await app.request("/api/auth/session", {
      headers: { Cookie: cookieHeader },
    });
    expect(sessionRefreshed.status).toBe(200);
    expect(sessionRefreshed.headers.get("set-cookie")).toContain("ias_session=");

    // Open SSE stream
    const sseController = new AbortController();
    const sseRes = await app.request("/api/events", {
      headers: { Cookie: cookieHeader },
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);
    const sseReader = sseRes.body!.getReader();
    await sseReader.read(); // initial status event

    // Advance past 60s revalidation cooldown and revoke alarmAuth in ibpvApi
    nowMs += 120_000;
    ibpv.nextAccessResult = { status: "revoked", reason: "alarm_auth_revoked" };

    // Arm command must fail with 401 ACCESS_REVOKED and disconnect SSE + delete push subs
    const armRevokedRes = await app.request("/api/alarm/arm", {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(armRevokedRes.status).toBe(401);
    expect(await armRevokedRes.json()).toMatchObject({
      error: { code: "ACCESS_REVOKED" },
    });
    expect(mqtt.pulseCalls).toHaveLength(0);

    const sseNext = await sseReader.read();
    const sseText = new TextDecoder().decode(sseNext.value ?? new Uint8Array());
    expect(sseText).toContain("event: session_revoked");
    sseController.abort();
    await sseReader.cancel().catch(() => {});

    // Physical state change does NOT send push to revoked user
    mqtt.emit("ALARM_ON");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pushGateway.sent).toHaveLength(0);

    // Rate limiting on /api/auth/login (max 10 attempts per 60s per IP)
    for (let i = 0; i < 9; i += 1) {
      const res = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "203.0.113.50",
        },
        body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
      });
      expect(res.status).toBe(200);
    }
    const tenthRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.50",
      },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    expect(tenthRes.status).toBe(200);

    const limitedRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.50",
      },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    expect(limitedRes.status).toBe(429);
    expect(await limitedRes.json()).toMatchObject({
      error: { code: "TOO_MANY_REQUESTS" },
    });
  });

  it("filters out revoked push subscribers when > 6h elapsed since last revalidation (4A)", async () => {
    const db: SqliteDatabase = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    let nowMs = Date.parse("2026-12-26T22:00:00.000Z");
    const config = loadConfig({
      NODE_ENV: "test",
      COMMAND_COOLDOWN_MS: "0",
      PUSH_REVALIDATE_MAX_AGE_HOURS: "6",
    });
    const logger = createLogger("test", () => {});
    const mqtt = new IntegrationFakeMqttGateway();
    const ibpv = new IntegrationFakeIbpvClient();
    const pushGateway = new IntegrationFakePushGateway();

    const { app, alarmModule, pushModule } = createServerApp({
      config,
      db,
      logger,
      mqttGateway: mqtt,
      ibpvAuthClient: ibpv,
      pushGateway,
      now: () => nowMs,
    });
    alarmModule.start();

    cleanups.push(async () => {
      pushModule.stop();
      await alarmModule.stop();
      db.close();
    });

    mqtt.emit("FALSE");

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sergio@ibpv.org", password: "valid-password" }),
    });
    const cookieHeader = extractSessionCookie(loginRes.headers.get("set-cookie"));

    const endpoint = "https://fcm.googleapis.com/fcm/send/device-4a-test";
    await app.request("/api/push/subscriptions", {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXRs",
          auth: "tBHItJI5svbpC7-H2zQ",
        },
        deviceLabel: "Chrome",
      }),
    });
    await app.request("/api/push/subscriptions/preferences", {
      method: "PATCH",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        notifyDisarm: true,
        notifyEvents: true,
        notifyAll: false,
      }),
    });

    // Advance 7h (> 6h max age) and revoke access in ibpvApi WITHOUT user opening IAS
    nowMs += 7 * 3600 * 1000;
    ibpv.nextAccessResult = { status: "revoked", reason: "user_inactive" };

    // Physical state change triggers push notification -> revalidates, cleans subscription, sends 0 pushes
    mqtt.emit("ALARM_ON");
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(pushGateway.sent).toHaveLength(0);
    expect(pushModule.subscriptionRepository.listAll()).toHaveLength(0);
  });
});

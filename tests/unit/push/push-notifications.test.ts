import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateVAPIDKeys } from "web-push";
import type { AlarmEventDto } from "../../../src/shared/alarm/contracts.js";
import { SqlitePushSubscriptionRepository } from "../../../src/server/push/infrastructure/sqlite-push-subscription.repository.js";
import { WebPushGateway } from "../../../src/server/push/infrastructure/web-push.gateway.js";
import type {
  PushDeliveryOutcome,
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../../../src/server/push/models/push.model.js";
import type { PushGateway } from "../../../src/server/push/repositories/push-gateway.js";
import {
  buildAlarmStatePushPayload,
  NotifyAlarmStateChangeUseCase,
} from "../../../src/server/push/use-cases/notify-alarm-state-change.use-case.js";
import { loadConfig } from "../../../src/server/shared/config.js";
import { openDatabase, runMigrations } from "../../../src/server/shared/db.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

class FakePushGateway implements PushGateway {
  publicKey: string | null = "test-public-key";
  sent: Array<{ subscriptionId: string; payload: PushNotificationPayload }> = [];
  outcomes = new Map<string, PushDeliveryOutcome>();

  isEnabled(): boolean {
    return this.publicKey !== null;
  }

  getPublicKey(): string | null {
    return this.publicKey;
  }

  async send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload
  ): Promise<PushDeliveryOutcome> {
    this.sent.push({ subscriptionId: subscription.id, payload });
    return this.outcomes.get(subscription.id) ?? "sent";
  }
}

describe("Web Push notifications", () => {
  it("validates VAPID keys in loadConfig (must configure both or neither)", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "development",
        VAPID_PUBLIC_KEY: "only-public",
      })
    ).toThrow(/VAPID_PRIVATE_KEY/);

    expect(() =>
      loadConfig({
        NODE_ENV: "development",
        VAPID_PRIVATE_KEY: "only-private",
      })
    ).toThrow(/VAPID_PUBLIC_KEY/);

    const valid = loadConfig({
      NODE_ENV: "development",
      VAPID_PUBLIC_KEY: "pub-123",
      VAPID_PRIVATE_KEY: "priv-123",
    });
    expect(valid.VAPID_PUBLIC_KEY).toBe("pub-123");
    expect(valid.VAPID_PRIVATE_KEY).toBe("priv-123");
  });

  it("formats notification messages for web user and physical key transitions", () => {
    const webArmed: AlarmEventDto = {
      id: 1,
      eventType: "armed",
      previousState: "disarmed",
      newState: "armed",
      origin: "web",
      commandId: "cmd-1",
      userNameSnapshot: "Sergio Teixeira Pimenta",
      createdAt: "2026-12-26T21:00:00.000Z",
    };
    expect(buildAlarmStatePushPayload(webArmed)).toEqual({
      title: "Alarme Ligado",
      body: "Sergio Teixeira Pimenta ativou o alarme",
      tag: "ias-alarm-state",
      url: "/",
    });

    const physicalDisarmed: AlarmEventDto = {
      id: 2,
      eventType: "disarmed",
      previousState: "armed",
      newState: "disarmed",
      origin: "physical",
      commandId: null,
      userNameSnapshot: null,
      createdAt: "2026-12-26T21:05:00.000Z",
    };
    expect(buildAlarmStatePushPayload(physicalDisarmed)).toEqual({
      title: "Alarme Desligado",
      body: "Chave física desativou o alarme",
      tag: "ias-alarm-state",
      url: "/",
    });

    const systemOnline: AlarmEventDto = {
      id: 3,
      eventType: "esp_online",
      previousState: "disarmed",
      newState: "disarmed",
      origin: "system",
      commandId: null,
      userNameSnapshot: null,
      createdAt: "2026-12-26T21:06:00.000Z",
    };
    expect(buildAlarmStatePushPayload(systemOnline)).toBeNull();
  });

  it("delivers push notifications, prunes gone subscriptions, and isolates failures", async () => {
    const db = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    db.prepare(
      "INSERT INTO users (id, external_id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("u1", "ext-1", "sergio@ibpv.org", "Sergio Pimenta", "2026-12-26T20:00:00.000Z", "2026-12-26T20:00:00.000Z");

    const repo = new SqlitePushSubscriptionRepository(db);
    repo.upsert({
      id: "sub-ok",
      userId: "u1",
      endpoint: "https://push.example.com/sub-ok",
      p256dh: "p256dh-value-ok-1234567890",
      auth: "auth-value-ok-123",
      deviceLabel: "Chrome · Linux",
      nowIso: "2026-12-26T20:01:00.000Z",
    });
    repo.upsert({
      id: "sub-gone",
      userId: "u1",
      endpoint: "https://push.example.com/sub-gone",
      p256dh: "p256dh-value-gone-12345678",
      auth: "auth-value-gone",
      deviceLabel: "Safari · iPhone",
      nowIso: "2026-12-26T20:02:00.000Z",
    });
    repo.upsert({
      id: "sub-fail",
      userId: "u1",
      endpoint: "https://push.example.com/sub-fail",
      p256dh: "p256dh-value-fail-12345678",
      auth: "auth-value-fail",
      deviceLabel: "Chrome · Android",
      nowIso: "2026-12-26T20:03:00.000Z",
    });

    const gateway = new FakePushGateway();
    gateway.outcomes.set("sub-ok", "sent");
    gateway.outcomes.set("sub-gone", "gone");
    gateway.outcomes.set("sub-fail", "failed");

    const logs: string[] = [];
    const logger = createLogger("test", (_level, line) => logs.push(line));
    const useCase = new NotifyAlarmStateChangeUseCase(
      gateway,
      repo,
      logger,
      () => Date.parse("2026-12-26T21:10:00.000Z")
    );

    await useCase.execute({
      id: 10,
      eventType: "armed",
      previousState: "disarmed",
      newState: "armed",
      origin: "web",
      commandId: "cmd-10",
      userNameSnapshot: "Sergio Pimenta",
      createdAt: "2026-12-26T21:10:00.000Z",
    });

    const remaining = repo.listAll();
    expect(remaining.map((s) => s.id)).toEqual(["sub-fail", "sub-ok"]);
    expect(remaining.find((s) => s.id === "sub-ok")?.lastUsedAt).toBe("2026-12-26T21:10:00.000Z");
    expect(remaining.find((s) => s.id === "sub-fail")?.lastUsedAt).toBeNull();
    expect(logs.some((line) => line.includes('"sent":1') && line.includes('"removed":1'))).toBe(
      true
    );

    db.close();
  });

  it("redacts p256dh and VAPID secrets in logger output", () => {
    const lines: string[] = [];
    const logger = createLogger("production", (_level, line) => lines.push(line));
    logger.info({
      operation: "push.test",
      source: "test",
      context: {
        p256dh: "secret-p256dh",
        vapidPrivateKey: "secret-vapid-priv",
      },
    });

    expect(lines[0]).not.toContain("secret-p256dh");
    expect(lines[0]).not.toContain("secret-vapid-priv");
    expect(lines[0]).toContain("[REDACTED]");
  });

  it("initializes real WebPushGateway with VAPID keys and handles disabled mode cleanly", () => {
    const logger = createLogger("test", () => {});
    const disabledGateway = new WebPushGateway({
      subject: "mailto:admin@ibpv.local",
      logger,
    });
    expect(disabledGateway.isEnabled()).toBe(false);
    expect(disabledGateway.getPublicKey()).toBeNull();

    const keys = generateVAPIDKeys();
    const enabledGateway = new WebPushGateway({
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: "mailto:admin@ibpv.local",
      logger,
    });
    expect(enabledGateway.isEnabled()).toBe(true);
    expect(enabledGateway.getPublicKey()).toBe(keys.publicKey);
  });
});

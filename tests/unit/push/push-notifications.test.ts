import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateVAPIDKeys } from "web-push";
import type { AlarmEventDto } from "../../../src/shared/alarm/contracts.js";
import { SqliteDisarmReminderRepository } from "../../../src/server/push/infrastructure/sqlite-disarm-reminder.repository.js";
import { SqlitePushSubscriptionRepository } from "../../../src/server/push/infrastructure/sqlite-push-subscription.repository.js";
import { WebPushGateway } from "../../../src/server/push/infrastructure/web-push.gateway.js";
import type {
  PushDeliveryOutcome,
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../../../src/server/push/models/push.model.js";
import {
  computeNextEscalation,
  PHYSICAL_DISARM_DELAY_MINUTES,
} from "../../../src/server/push/models/reminder-escalation.js";
import type { PushGateway } from "../../../src/server/push/repositories/push-gateway.js";
import {
  buildAlarmStatePushPayload,
  NotifyAlarmStateChangeUseCase,
} from "../../../src/server/push/use-cases/notify-alarm-state-change.use-case.js";
import { ProcessDueDisarmReminderUseCase } from "../../../src/server/push/use-cases/process-due-disarm-reminder.use-case.js";
import { ScheduleDisarmReminderUseCase } from "../../../src/server/push/use-cases/schedule-disarm-reminder.use-case.js";
import { UpdatePushPreferencesUseCase } from "../../../src/server/push/use-cases/update-push-preferences.use-case.js";
import { loadConfig } from "../../../src/server/shared/config.js";
import { openDatabase, runMigrations } from "../../../src/server/shared/db.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

class FakePushGateway implements PushGateway {
  publicKey: string | null = "test-public-key";
  sent: Array<{ subscriptionId: string; userId: string; payload: PushNotificationPayload }> = [];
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
    this.sent.push({ subscriptionId: subscription.id, userId: subscription.userId, payload });
    return this.outcomes.get(subscription.id) ?? "sent";
  }
}

describe("Web Push notifications, preferences & escalated reminders", () => {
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
      body: "Fonte externa desativou o alarme",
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

  it("computes escalation steps 30m -> 3h -> 6h -> 12h capped at 12h", () => {
    const baseMs = Date.parse("2026-12-26T20:00:00.000Z");

    const s0 = computeNextEscalation(0, baseMs);
    expect(s0.nextDelayMinutes).toBe(30);
    expect(s0.nextStep).toBe(1);

    const s1 = computeNextEscalation(s0.nextStep, baseMs);
    expect(s1.nextDelayMinutes).toBe(180);
    expect(s1.nextStep).toBe(2);

    const s2 = computeNextEscalation(s1.nextStep, baseMs);
    expect(s2.nextDelayMinutes).toBe(360);
    expect(s2.nextStep).toBe(3);

    const s3 = computeNextEscalation(s2.nextStep, baseMs);
    expect(s3.nextDelayMinutes).toBe(720);
    expect(s3.nextStep).toBe(3);

    const s4 = computeNextEscalation(s3.nextStep, baseMs);
    expect(s4.nextDelayMinutes).toBe(720);
    expect(s4.nextStep).toBe(3);
  });

  it("delivers alarm events only to notifyEvents/notifyAll and prunes gone subscriptions", async () => {
    const db = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    db.prepare(
      "INSERT INTO users (id, external_id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("u1", "ext-1", "sergio@ibpv.org", "Sergio Pimenta", "2026-12-26T20:00:00.000Z", "2026-12-26T20:00:00.000Z");

    const repo = new SqlitePushSubscriptionRepository(db);
    const reminderRepo = new SqliteDisarmReminderRepository(db);

    repo.upsert({
      id: "sub-disarm-only",
      userId: "u1",
      endpoint: "https://push.example.com/sub-disarm-only",
      p256dh: "p256dh-value-only-12345678",
      auth: "auth-value-only",
      deviceLabel: "Desktop",
      nowIso: "2026-12-26T20:00:00.000Z",
    });
    repo.upsert({
      id: "sub-ok",
      userId: "u1",
      endpoint: "https://push.example.com/sub-ok",
      p256dh: "p256dh-value-ok-1234567890",
      auth: "auth-value-ok-123",
      deviceLabel: "Chrome · Linux",
      nowIso: "2026-12-26T20:01:00.000Z",
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/sub-ok",
      "u1",
      { notifyDisarm: true, notifyEvents: true, notifyAll: false },
      "2026-12-26T20:01:00.000Z"
    );

    repo.upsert({
      id: "sub-gone",
      userId: "u1",
      endpoint: "https://push.example.com/sub-gone",
      p256dh: "p256dh-value-gone-12345678",
      auth: "auth-value-gone",
      deviceLabel: "Safari · iPhone",
      nowIso: "2026-12-26T20:02:00.000Z",
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/sub-gone",
      "u1",
      { notifyDisarm: true, notifyEvents: false, notifyAll: true },
      "2026-12-26T20:02:00.000Z"
    );

    const gateway = new FakePushGateway();
    gateway.outcomes.set("sub-ok", "sent");
    gateway.outcomes.set("sub-gone", "gone");

    const logs: string[] = [];
    const logger = createLogger("test", (_level, line) => logs.push(line));
    const useCase = new NotifyAlarmStateChangeUseCase(
      gateway,
      repo,
      reminderRepo,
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

    // Only sub-ok and sub-gone had notifyEvents/notifyAll; sub-disarm-only was NOT notified
    expect(gateway.sent.map((s) => s.subscriptionId).sort()).toEqual(["sub-gone", "sub-ok"]);
    const remaining = repo.listAll();
    expect(remaining.map((s) => s.id).sort()).toEqual(["sub-disarm-only", "sub-ok"]);
    expect(logs.some((line) => line.includes('"sent":1') && line.includes('"removed":1'))).toBe(
      true
    );

    db.close();
  });

  it("handles web disarm reminders, physical 12h reminders, escalation, arm cancellation, and toggle off removal", async () => {
    const db = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    db.prepare(
      "INSERT INTO users (id, external_id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("u1", "ext-1", "sergio@ibpv.org", "Sergio", "2026-12-26T20:00:00.000Z", "2026-12-26T20:00:00.000Z");
    db.prepare(
      "INSERT INTO users (id, external_id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("u2", "ext-2", "maria@ibpv.org", "Maria", "2026-12-26T20:00:00.000Z", "2026-12-26T20:00:00.000Z");
    db.prepare(
      "INSERT INTO users (id, external_id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("u3", "ext-3", "pedro@ibpv.org", "Pedro", "2026-12-26T20:00:00.000Z", "2026-12-26T20:00:00.000Z");

    const repo = new SqlitePushSubscriptionRepository(db);
    const reminderRepo = new SqliteDisarmReminderRepository(db);
    const gateway = new FakePushGateway();
    const logger = createLogger("test", () => {});

    let currentMs = Date.parse("2026-12-26T20:00:00.000Z");
    const now = () => currentMs;

    // u1: Desarme only (default)
    repo.upsert({
      id: "sub-u1",
      userId: "u1",
      endpoint: "https://push.example.com/u1",
      p256dh: "p256dh-u1-1234567890",
      auth: "auth-u1-123",
      deviceLabel: "Android",
      nowIso: new Date(currentMs).toISOString(),
    });
    // u2: Eventos only (notifyDisarm=1, notifyEvents=1, notifyAll=0)
    repo.upsert({
      id: "sub-u2",
      userId: "u2",
      endpoint: "https://push.example.com/u2",
      p256dh: "p256dh-u2-1234567890",
      auth: "auth-u2-123",
      deviceLabel: "Desktop",
      nowIso: new Date(currentMs).toISOString(),
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/u2",
      "u2",
      { notifyDisarm: true, notifyEvents: true, notifyAll: false },
      new Date(currentMs).toISOString()
    );
    // u3: Todos (notifyAll=1)
    repo.upsert({
      id: "sub-u3",
      userId: "u3",
      endpoint: "https://push.example.com/u3",
      p256dh: "p256dh-u3-1234567890",
      auth: "auth-u3-123",
      deviceLabel: "iPhone",
      nowIso: new Date(currentMs).toISOString(),
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/u3",
      "u3",
      { notifyDisarm: true, notifyEvents: false, notifyAll: true },
      new Date(currentMs).toISOString()
    );

    const scheduleUseCase = new ScheduleDisarmReminderUseCase(() => "disarmed", reminderRepo, now);
    const processUseCase = new ProcessDueDisarmReminderUseCase(
      () => "disarmed",
      gateway,
      repo,
      reminderRepo,
      logger,
      now
    );
    const notifyStateUseCase = new NotifyAlarmStateChangeUseCase(
      gateway,
      repo,
      reminderRepo,
      logger,
      now
    );

    // 1) User u1 chooses 5 minutes reminder
    scheduleUseCase.execute({ userId: "u1", userNameSnapshot: "Sergio" }, { delayMinutes: 5 });

    // Before 5 min -> nothing sent
    currentMs += 4 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(0);

    // At +5 min -> sends to u1 (owner) and u3 (notifyAll), NOT u2
    currentMs += 1 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent.map((s) => s.userId).sort()).toEqual(["u1", "u3"]);
    expect(gateway.sent[0]?.payload.title).toBe("Alarme ainda desarmado");
    expect(gateway.sent.find((s) => s.userId === "u1")?.payload.body).toBe(
      "Você desativou o alarme há 5 min"
    );
    expect(gateway.sent.find((s) => s.userId === "u3")?.payload.body).toBe(
      "Sergio desativou o alarme há 5 min"
    );
    gateway.sent.length = 0;

    // Next escalation is +30 min
    currentMs += 29 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(0);

    currentMs += 1 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent.map((s) => s.userId).sort()).toEqual(["u1", "u3"]);
    gateway.sent.length = 0;

    // Next escalation is +3h (180 min)
    const activeAfterSecond = reminderRepo.getActive();
    expect(activeAfterSecond?.escalationStep).toBe(2);

    // Re-arming clears reminder immediately
    await notifyStateUseCase.execute({
      id: 11,
      eventType: "armed",
      previousState: "disarmed",
      newState: "armed",
      origin: "web",
      commandId: "c11",
      userNameSnapshot: "Sergio",
      createdAt: new Date(currentMs).toISOString(),
    });
    expect(reminderRepo.getActive()).toBeNull();
    gateway.sent.length = 0;

    // 2) Physical key disarm schedules 12h reminder exclusively for notifyAll (u3)
    await notifyStateUseCase.execute({
      id: 12,
      eventType: "disarmed",
      previousState: "armed",
      newState: "disarmed",
      origin: "physical",
      commandId: null,
      userNameSnapshot: null,
      createdAt: new Date(currentMs).toISOString(),
    });
    gateway.sent.length = 0;

    const physicalReminder = reminderRepo.getActive();
    expect(physicalReminder?.origin).toBe("physical");
    expect(physicalReminder?.initialDelayMinutes).toBe(PHYSICAL_DISARM_DELAY_MINUTES);

    currentMs += 11 * 60 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(0);

    currentMs += 1 * 60 * 60_000;
    await processUseCase.execute();
    expect(gateway.sent.map((s) => s.userId)).toEqual(["u3"]);
    expect(gateway.sent[0]?.payload.body).toContain("fonte externa");

    // 3) Disabling notifyDisarm toggle removes the subscription
    const updatePrefsUseCase = new UpdatePushPreferencesUseCase(repo, now);
    const updated = updatePrefsUseCase.execute("u1", {
      endpoint: "https://push.example.com/u1",
      notifyDisarm: false,
      notifyEvents: false,
      notifyAll: false,
    });
    expect(updated).toEqual({ subscribed: false, preferences: null });
    expect(repo.hasAnyForUser("u1")).toBe(false);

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

  it("alerts notifyAll subscribers once at 00:00 America/Sao_Paulo when alarm is disarmed, even without a scheduled reminder", async () => {
    const db = openDatabase(":memory:");
    runMigrations(db, path.resolve("migrations"));

    let currentMs = Date.parse("2026-12-28T02:59:00.000Z"); // 23:59 Sao Paulo
    let alarmState: "armed" | "disarmed" = "disarmed";
    const now = () => currentMs;
    const nowIso = () => new Date(currentMs).toISOString();

    db.prepare(
      `INSERT INTO users (id, external_id, email, name, created_at, updated_at)
       VALUES
         ('u1', '1', 'u1@ibpv.org', 'Sergio', ?, ?),
         ('u2', '2', 'u2@ibpv.org', 'Ana', ?, ?),
         ('u3', '3', 'u3@ibpv.org', 'Pedro', ?, ?)`
    ).run(nowIso(), nowIso(), nowIso(), nowIso(), nowIso(), nowIso());

    const repo = new SqlitePushSubscriptionRepository(db);
    const reminderRepo = new SqliteDisarmReminderRepository(db);
    const gateway = new FakePushGateway();
    const logger = createLogger("test", () => {});

    // u1: Desarme only; u2: Eventos; u3: Todos
    repo.upsert({
      id: "s1",
      userId: "u1",
      endpoint: "https://push.example.com/u1",
      p256dh: "p1",
      auth: "a1",
      deviceLabel: "Android",
      nowIso: nowIso(),
    });
    repo.upsert({
      id: "s2",
      userId: "u2",
      endpoint: "https://push.example.com/u2",
      p256dh: "p2",
      auth: "a2",
      deviceLabel: "iPhone",
      nowIso: nowIso(),
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/u2",
      "u2",
      { notifyDisarm: true, notifyEvents: true, notifyAll: false },
      nowIso()
    );
    repo.upsert({
      id: "s3",
      userId: "u3",
      endpoint: "https://push.example.com/u3",
      p256dh: "p3",
      auth: "a3",
      deviceLabel: "Desktop",
      nowIso: nowIso(),
    });
    repo.updatePreferencesByEndpointForUser(
      "https://push.example.com/u3",
      "u3",
      { notifyDisarm: true, notifyEvents: false, notifyAll: true },
      nowIso()
    );

    // Schedule a later manual reminder for u1 so we can verify coexistence
    const scheduleUseCase = new ScheduleDisarmReminderUseCase(() => alarmState, reminderRepo, now);
    scheduleUseCase.execute({ userId: "u1", userNameSnapshot: "Sergio" }, { delayMinutes: 120 });

    const processUseCase = new ProcessDueDisarmReminderUseCase(
      () => alarmState,
      gateway,
      repo,
      reminderRepo,
      logger,
      now
    );

    // 23:59 Sao Paulo -> does NOT send midnight alert
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(0);

    // 00:00 Sao Paulo (03:00Z) -> sends ONLY to notifyAll (u3), keeping u1's manual reminder intact
    currentMs = Date.parse("2026-12-28T03:00:00.000Z");
    await processUseCase.execute();
    expect(gateway.sent.map((s) => s.userId)).toEqual(["u3"]);
    expect(gateway.sent[0]?.payload).toMatchObject({
      title: "Alarme ainda desarmado",
      tag: "ias-midnight-disarm",
    });
    expect(reminderRepo.getActive()?.userId).toBe("u1");

    // 00:02 Sao Paulo (03:02Z) -> does NOT duplicate within the same night
    currentMs = Date.parse("2026-12-28T03:02:00.000Z");
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(1);

    // Next night at 00:00 Sao Paulo while ARMED -> does NOT send
    alarmState = "armed";
    currentMs = Date.parse("2026-12-29T03:00:00.000Z");
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(1);

    // Disarmed at 00:01 Sao Paulo on 2026-12-29 (still inside 5-min window, no reminder scheduled) -> sends again
    alarmState = "disarmed";
    currentMs = Date.parse("2026-12-29T03:01:00.000Z");
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(2);
    expect(gateway.sent[1]?.userId).toBe("u3");

    // 00:05 Sao Paulo on 2026-12-30 -> outside 5-min window -> does NOT send
    currentMs = Date.parse("2026-12-30T03:05:00.000Z");
    await processUseCase.execute();
    expect(gateway.sent).toHaveLength(2);

    db.close();
  });
});

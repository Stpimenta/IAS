import {
  DISARM_REMINDER_DELAYS_MINUTES,
  disarmReminderResponseSchema,
  pushCheckResponseSchema,
  pushConfigResponseSchema,
  pushSubscribeResponseSchema,
  pushTestResponseSchema,
  pushUnsubscribeResponseSchema,
  pushUpdatePreferencesResponseSchema,
  type DisarmReminderResponse,
  type PushCheckResponse,
  type PushConfigResponse,
  type PushPreferencesDto,
  type PushSubscribeResponse,
  type PushTestResponse,
  type PushUnsubscribeResponse,
  type PushUpdatePreferencesResponse,
} from "@shared/push/contracts";
import { parseJsonResponse } from "../../alarm/api/alarm-client";

export interface PushEnvironmentInfo {
  supported: boolean;
  isSecureContext: boolean;
  isIos: boolean;
  isStandalone: boolean;
  permission: NotificationPermission | "unsupported";
}

export function detectPushEnvironment(): PushEnvironmentInfo {
  if (typeof window === "undefined") {
    return {
      supported: false,
      isSecureContext: false,
      isIos: false,
      isStandalone: false,
      permission: "unsupported",
    };
  }

  const ua = navigator.userAgent ?? "";
  const isIos =
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const supported =
    "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;

  return {
    supported,
    isSecureContext: window.isSecureContext,
    isIos,
    isStandalone,
    permission: "Notification" in window ? Notification.permission : "unsupported",
  };
}

export function detectDeviceLabel(): string {
  if (typeof navigator === "undefined") {
    return "Dispositivo";
  }

  const ua = navigator.userAgent ?? "";
  let os = "Dispositivo";
  if (/iphone/i.test(ua)) os = "iPhone";
  else if (/ipad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    os = "iPad";
  } else if (/android/i.test(ua)) os = "Android";
  else if (/windows/i.test(ua)) os = "Windows";
  else if (/macintosh|mac os/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  let browser = "Navegador";
  if (/edg\//i.test(ua)) browser = "Edge";
  else if (/chrome|crios/i.test(ua)) browser = "Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua)) browser = "Safari";

  return `${browser} · ${os}`.slice(0, 80);
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const output = new Uint8Array(buffer);

  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }

  return output;
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

export function extractPushSubscriptionKeys(subscription: PushSubscription): {
  endpoint: string;
  keys: { p256dh: string; auth: string };
} | null {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return null;
  }
  return {
    endpoint: json.endpoint,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  };
}

export async function fetchPushConfig(): Promise<PushConfigResponse> {
  const response = await fetch("/api/push/config", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, pushConfigResponseSchema);
}

export async function checkPushSubscription(endpoint: string): Promise<PushCheckResponse> {
  const response = await fetch("/api/push/subscriptions/check", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ endpoint }),
  });
  return parseJsonResponse(response, pushCheckResponseSchema);
}

export async function subscribePush(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceLabel: string;
}): Promise<PushSubscribeResponse> {
  const response = await fetch("/api/push/subscriptions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(input),
  });
  return parseJsonResponse(response, pushSubscribeResponseSchema);
}

export async function unsubscribePush(endpoint: string): Promise<PushUnsubscribeResponse> {
  const response = await fetch("/api/push/unsubscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ endpoint }),
  });
  return parseJsonResponse(response, pushUnsubscribeResponseSchema);
}

export async function updatePushPreferences(
  input: PushPreferencesDto & { endpoint: string }
): Promise<PushUpdatePreferencesResponse> {
  const response = await fetch("/api/push/subscriptions/preferences", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(input),
  });
  return parseJsonResponse(response, pushUpdatePreferencesResponseSchema);
}

export type DisarmReminderDelayMinutes = (typeof DISARM_REMINDER_DELAYS_MINUTES)[number];

export async function scheduleDisarmReminder(
  delayMinutes: DisarmReminderDelayMinutes
): Promise<DisarmReminderResponse> {
  const response = await fetch("/api/push/disarm-reminder", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ delayMinutes }),
  });
  return parseJsonResponse(response, disarmReminderResponseSchema);
}

export async function sendTestPush(endpoint?: string): Promise<PushTestResponse> {
  const response = await fetch("/api/push/test", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });
  return parseJsonResponse(response, pushTestResponseSchema);
}

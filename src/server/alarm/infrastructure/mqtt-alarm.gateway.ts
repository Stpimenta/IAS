import crypto from "node:crypto";
import mqtt, { type MqttClient } from "mqtt";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import { executeBackgroundOperation } from "../../shared/errors/execute-operation.js";
import type { Logger } from "../../shared/logging/logger.js";
import type { MqttGateway, MqttIncomingMessage } from "../repositories/mqtt-gateway.js";

export interface MqttAlarmGatewayOptions {
  brokerUrl: string;
  espId: string;
  publishTopic?: string;
  subscribeTopic?: string;
  logger: Logger;
}

/**
 * MQTT adapter preserving the frozen ESP-01 topic contract:
 * - Commands: `<ESP_ID>/reciver` (PULSE/<ms>, STATE)
 * - Telemetry: `<ESP_ID>/sender` (TRUE, FALSE, ALARM_ON, ALARM_OFF, <ms> MS PULSE)
 */
export class MqttAlarmGateway implements MqttGateway {
  private client: MqttClient | null = null;
  private connected = false;
  private readonly messageListeners = new Set<(message: MqttIncomingMessage) => void>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly commandTopic: string;
  private readonly statusTopic: string;

  constructor(private readonly options: MqttAlarmGatewayOptions) {
    this.commandTopic = options.publishTopic ?? `${options.espId}/reciver`;
    this.statusTopic = options.subscribeTopic ?? `${options.espId}/sender`;
  }

  connect(): void {
    if (this.client) {
      return;
    }

    const clientId = `ias-server-${crypto.randomBytes(4).toString("hex")}`;
    const client = mqtt.connect(this.options.brokerUrl, {
      clientId,
      clean: true,
      reconnectPeriod: 3000,
      connectTimeout: 10000,
      keepalive: 30,
    });
    this.client = client;

    client.on("connect", () => {
      void executeBackgroundOperation(
        this.options.logger,
        {
          operation: "mqtt.connect",
          source: "mqtt-alarm.gateway.ts",
          context: { espId: this.options.espId },
        },
        () => {
          this.setConnected(true);
          client.subscribe(this.statusTopic, { qos: 0 }, (err) => {
            if (err) {
              this.options.logger.error({
                operation: "mqtt.subscribe",
                source: "mqtt-alarm.gateway.ts",
                code: "MQTT_SUBSCRIBE_FAILED",
                error: new InfrastructureError("Failed to subscribe ESP sender topic", {
                  service: "mqtt",
                  endpoint: this.options.brokerUrl,
                  cause: err,
                }),
              });
              return;
            }
            this.publishStateRequest();
          });
        }
      );
    });

    client.on("message", (topic, payloadBuffer, packet) => {
      if (topic !== this.statusTopic) {
        return;
      }

      const payload = payloadBuffer.toString("utf8");
      const retain = Boolean(packet?.retain);

      void executeBackgroundOperation(
        this.options.logger,
        {
          operation: "mqtt.message",
          source: "mqtt-alarm.gateway.ts",
          context: { retain },
        },
        () => {
          for (const listener of this.messageListeners) {
            listener({ payload, retain });
          }
        }
      );
    });

    client.on("offline", () => {
      this.setConnected(false);
    });

    client.on("close", () => {
      this.setConnected(false);
    });

    client.on("error", (err) => {
      this.options.logger.error({
        operation: "mqtt.error",
        source: "mqtt-alarm.gateway.ts",
        code: "MQTT_CLIENT_ERROR",
        error: new InfrastructureError("MQTT connection error", {
          service: "mqtt",
          endpoint: this.options.brokerUrl,
          cause: err,
        }),
      });
    });
  }

  async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.setConnected(false);

    if (!client) {
      return;
    }

    await new Promise<void>((resolve) => {
      client.end(false, {}, () => resolve());
    });
  }

  publishPulse(durationMs: number): void {
    this.publishCommand(`PULSE/${Math.trunc(durationMs)}`);
  }

  publishStateRequest(): void {
    this.publishCommand("STATE");
  }

  isConnected(): boolean {
    return this.connected;
  }

  onMessage(listener: (message: MqttIncomingMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  private publishCommand(command: string): void {
    if (!this.client || !this.connected) {
      throw new InfrastructureError("MQTT broker is not connected", {
        service: "mqtt",
        endpoint: this.options.brokerUrl,
      });
    }

    this.client.publish(this.commandTopic, command, { qos: 0, retain: false }, (err) => {
      if (err) {
        this.options.logger.error({
          operation: "mqtt.publish",
          source: "mqtt-alarm.gateway.ts",
          code: "MQTT_PUBLISH_FAILED",
          error: new InfrastructureError("Failed to publish command to ESP", {
            service: "mqtt",
            endpoint: this.options.brokerUrl,
            cause: err,
          }),
        });
      }
    });
  }

  private setConnected(nextConnected: boolean): void {
    if (this.connected === nextConnected) {
      return;
    }
    this.connected = nextConnected;
    for (const listener of this.connectionListeners) {
      listener(nextConnected);
    }
  }
}

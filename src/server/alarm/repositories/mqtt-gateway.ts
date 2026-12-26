export interface MqttIncomingMessage {
  payload: string;
  retain: boolean;
}

export interface MqttGateway {
  connect(): void;
  disconnect(): Promise<void>;
  publishPulse(durationMs: number): void;
  publishStateRequest(): void;
  isConnected(): boolean;
  onMessage(listener: (message: MqttIncomingMessage) => void): () => void;
  onConnectionChange(listener: (connected: boolean) => void): () => void;
}

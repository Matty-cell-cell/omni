/**
 * Push notifications through the Expo push service, which relays to Apple
 * (APNs) and Google (FCM). The service itself is free; it needs the app built
 * with an EAS project id plus APNs/FCM credentials configured in EAS.
 */
export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
  /** Groups notifications from one conversation together on the device. */
  threadId?: string;
  channelId?: string;
  priority?: 'default' | 'high';
}

export interface PushTransport {
  send(messages: PushMessage[]): Promise<{ invalidTokens: string[] }>;
}

export class ExpoPushTransport implements PushTransport {
  constructor(
    private readonly accessToken: string | undefined,
    private readonly endpoint = 'https://exp.host/--/api/v2/push/send',
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(messages: PushMessage[]) {
    const invalidTokens: string[] = [];
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: JSON.stringify(
          chunk.map((m) => ({
            to: m.to,
            title: m.title,
            body: m.body,
            data: m.data,
            sound: m.sound === null ? undefined : 'default',
            threadId: m.threadId,
            channelId: m.channelId ?? 'messages',
            priority: m.priority ?? 'high',
          })),
        ),
      });
      if (!res.ok) throw new Error(`push service responded ${res.status}`);
      const body = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
      body.data?.forEach((ticket, idx) => {
        if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') invalidTokens.push(chunk[idx]!.to);
      });
    }
    return { invalidTokens };
  }
}

/** Used when push is disabled: records what would have been sent. */
export class MemoryPushTransport implements PushTransport {
  readonly sent: PushMessage[] = [];
  async send(messages: PushMessage[]) {
    this.sent.push(...messages);
    if (this.sent.length > 500) this.sent.splice(0, this.sent.length - 500);
    return { invalidTokens: [] };
  }
}

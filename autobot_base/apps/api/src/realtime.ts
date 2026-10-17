import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { Redis } from "ioredis";
import type { Env } from "./http.js";

export const wsChannel = (wid: string) => `rt:ws:${wid}`;
export const convChannel = (cid: string) => `rt:conv:${cid}`;

export function publisher(redis: Redis) {
  return (channel: "ws" | "conv", wid: string, cid: string, event: Record<string, unknown>) => {
    void redis.publish(channel === "ws" ? wsChannel(wid) : convChannel(cid), JSON.stringify(event)).catch(() => {});
  };
}

/** Streams Redis pub/sub messages to the client as SSE with keepalives; cleans up its subscriber on disconnect. */
export function sseChannel(c: Context<Env>, redis: Redis, channels: string[]) {
  return streamSSE(c, async (stream) => {
    const sub = redis.duplicate();
    let closed = false;
    const done = new Promise<void>((resolve) => stream.onAbort(() => { closed = true; resolve(); }));
    sub.on("message", (_ch, msg) => { if (!closed) void stream.writeSSE({ event: "message", data: msg }).catch(() => {}); });
    await sub.subscribe(...channels);
    await stream.writeSSE({ event: "ready", data: "{}" });
    const ka = setInterval(() => { if (!closed) void stream.writeSSE({ event: "ping", data: "{}" }).catch(() => {}); }, 20_000);
    await done;
    clearInterval(ka);
    sub.disconnect();
  });
}

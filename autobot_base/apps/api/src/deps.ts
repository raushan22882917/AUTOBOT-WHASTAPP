import type { Redis } from "ioredis";
import type { Db } from "@agentbase/db";
import { publisher } from "./realtime.js";
import type { Embedder } from "@agentbase/ingest";
import type { ProcedureEngine, ProviderRegistry, RuntimeDeps, ToolRuntime } from "@agentbase/ai";

export interface Mailer {
  send(msg: { to: string; subject: string; text: string }): Promise<void>;
}

export const consoleMailer: Mailer = {
  async send(m) {
    // Bodies contain single-use tokens: only print them outside production.
    const body = process.env.NODE_ENV === "production" ? {} : { text: m.text };
    console.log(JSON.stringify({ level: "info", msg: "mail", to: m.to, subject: m.subject, ...body }));
  },
};

export interface Config {
  webOrigin: string;
  secureCookies: boolean;
  /** Requests per minute allowed per API key. */
  apiKeyRatePerMin: number;
  /** HMAC key for visitor session tokens (>= 32 chars in production). */
  signingKey: string;
  /** 32-byte KEK for secret envelope encryption (base64 in env). */
  masterKey: Buffer;
  /** Override provider API hosts (tests / regional endpoints), e.g. { "api.telegram.org": "http://localhost:9" }. */
  channelBases?: Record<string, string>;
  channelFetch?: import("@agentbase/ingest").SafeFetchOptions;
  /** Process channel webhooks inline (tests) instead of acknowledging first. */
  channelSync?: boolean;
  /** Workspace slugs treated as paid for publishing (internal/testing accounts). */
  complimentarySlugs?: string[];
  metricsToken?: string;
  reportError?: (err: unknown, ctx: { requestId: string; path: string }) => void;
  razorpay?: import("./razorpay.js").RazorpayConfig;
  stripe?: import("./platform.js").StripeConfig;
  webhookFetch?: import("@agentbase/ingest").SafeFetchOptions;
  /** Public base URL of this API (used to build embed snippets). */
  publicUrl: string;
}

export interface Jobs {
  enqueue(name: "ingest", data: { workspaceId: string; sourceId: string }): Promise<void>;
}

export interface Deps {
  /** Set by the channels module: pushes a human reply into the customer's original channel. */
  deliverToChannel?: (workspaceId: string, conversationId: string, text: string) => Promise<boolean>;
  emit?: (event: string, workspaceId: string, payload: Record<string, unknown>) => Promise<void>;
  jobs: Jobs;
  embedder: Embedder;
  providers: ProviderRegistry;
  tools?: ToolRuntime;
  procedures?: ProcedureEngine;
  db: Db;
  redis: Redis;
  mailer: Mailer;
  config: Config;
}

export const runtimeOf = (d: Deps): RuntimeDeps => ({ db: d.db, embedder: d.embedder, providers: d.providers, tools: d.tools, procedures: d.procedures, publish: publisher(d.redis) });

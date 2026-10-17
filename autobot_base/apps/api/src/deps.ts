import type { Redis } from "ioredis";
import type { Db } from "@agentbase/db";
import type { Embedder } from "@agentbase/ingest";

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
}

export interface Jobs {
  enqueue(name: "ingest", data: { workspaceId: string; sourceId: string }): Promise<void>;
}

export interface Deps {
  jobs: Jobs;
  embedder: Embedder;
  db: Db;
  redis: Redis;
  mailer: Mailer;
  config: Config;
}

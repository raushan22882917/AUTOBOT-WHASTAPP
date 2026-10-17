import type { Redis } from "ioredis";
import type { Db } from "@agentbase/db";

export interface Mailer {
  send(msg: { to: string; subject: string; text: string }): Promise<void>;
}

export const consoleMailer: Mailer = {
  async send(m) {
    // Dev only: never use in production, bodies contain single-use tokens.
    console.log(JSON.stringify({ level: "info", msg: "mail", to: m.to, subject: m.subject, text: m.text }));
  },
};

export interface Config {
  webOrigin: string;
  secureCookies: boolean;
  /** Requests per minute allowed per API key. */
  apiKeyRatePerMin: number;
}

export interface Deps {
  db: Db;
  redis: Redis;
  mailer: Mailer;
  config: Config;
}

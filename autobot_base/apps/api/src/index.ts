import { serve } from "@hono/node-server";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { createProcedureEngine, createToolRuntime, emitEvent, registryFromEnv } from "@agentbase/ai";
import { parseMasterKey } from "@agentbase/core";
import { embedderFromEnv } from "@agentbase/ingest";
import { createDb } from "@agentbase/db";
import { createApp } from "./app.js";
import { consoleMailer } from "./deps.js";

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};
const prod = process.env.NODE_ENV === "production";

const { db, close } = createDb(need("DATABASE_URL"));
const redis = new Redis(need("REDIS_URL"), { maxRetriesPerRequest: 2 });
if (process.env.RAZORPAY_KEY_ID?.startsWith("rzp_live_") && process.env.RAZORPAY_ALLOW_LIVE !== "1") console.log(JSON.stringify({ level: "warn", msg: "Razorpay LIVE key present but disabled: set RAZORPAY_ALLOW_LIVE=1 once webhook, plans and seller details are configured" }));
const masterKey = parseMasterKey(process.env.MASTER_KEY);
const emit = async (event: string, wid: string, payload: Record<string, unknown>) => { await emitEvent(db, wid, event, payload); };
const tools = createToolRuntime({ db, masterKey, emit, rateLimit: async (key, limit, windowSec) => { const n = await redis.incr(`rl:${key}`); if (n === 1) await redis.expire(`rl:${key}`, windowSec); return n <= limit; } });
const queue = new Queue("ingest", { connection: new Redis(need("REDIS_URL"), { maxRetriesPerRequest: null }), defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 500, removeOnFail: 1000 } });
const app = createApp({
  db, redis, mailer: consoleMailer, embedder: embedderFromEnv(), providers: registryFromEnv(), emit, tools, procedures: createProcedureEngine(db, tools),
  jobs: { async enqueue(name, data) { await queue.add(name, data); } },
  config: { webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000", secureCookies: prod, apiKeyRatePerMin: 600, signingKey: need("SIGNING_KEY"), masterKey, complimentarySlugs: (process.env.COMPLIMENTARY_WORKSPACES ?? "").split(",").map((x) => x.trim()).filter(Boolean), razorpay: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET && process.env.RAZORPAY_WEBHOOK_SECRET && (!process.env.RAZORPAY_KEY_ID.startsWith("rzp_live_") || process.env.RAZORPAY_ALLOW_LIVE === "1") ? { keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET, webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET, plans: { standard: process.env.RAZORPAY_PLAN_STANDARD, pro: process.env.RAZORPAY_PLAN_PRO }, callbackUrl: `${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/dashboard#/settings/billing`, seller: { name: process.env.SELLER_NAME ?? "Agentbase", gstin: process.env.SELLER_GSTIN ?? "", stateCode: process.env.SELLER_STATE_CODE ?? "29", address: process.env.SELLER_ADDRESS ?? "" } } : undefined, metricsToken: process.env.METRICS_TOKEN, stripe: process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET ? { secretKey: process.env.STRIPE_SECRET_KEY, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET, prices: { standard: process.env.STRIPE_PRICE_STANDARD, pro: process.env.STRIPE_PRICE_PRO }, successUrl: `${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/dashboard?billing=success`, cancelUrl: `${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/dashboard?billing=cancel` } : undefined, publicUrl: process.env.PUBLIC_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}` },
});

const server = serve({ fetch: app.fetch, port: Number(process.env.API_PORT ?? 4000) });
console.log(JSON.stringify({ level: "info", msg: "api listening", port: process.env.API_PORT ?? 4000 }));

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  await Promise.allSettled([close(), redis.quit(), queue.close()]);
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

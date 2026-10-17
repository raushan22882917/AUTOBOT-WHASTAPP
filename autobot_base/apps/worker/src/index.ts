import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { createDb } from "@agentbase/db";
import { emitEvent, runDueDeliveries } from "@agentbase/ai";
import { parseMasterKey } from "@agentbase/core";
import { embedderFromEnv, processSource } from "@agentbase/ingest";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is required`); return v; };
const log = (o: object) => console.log(JSON.stringify({ level: "info", ...o }));

const connection = new Redis(need("REDIS_URL"), { maxRetriesPerRequest: null });
const { db, close } = createDb(need("DATABASE_URL"), { max: 10 });
const embedder = embedderFromEnv();
const masterKey = parseMasterKey(process.env.MASTER_KEY);

const ingest = new Worker<{ workspaceId: string; sourceId: string }>(
  "ingest",
  async (job) => {
    const r = await processSource({ db, embedder, onStatus: (e) => emitEvent(db, e.workspaceId, "source.status_changed", { source_id: e.sourceId, status: e.status, error: e.error ?? null }).then(() => {}) }, job.data.workspaceId, job.data.sourceId);
    log({ msg: "ingest", source: job.data.sourceId, result: r ?? "failed" });
  },
  { connection, concurrency: 3 },
);
ingest.on("failed", (job, err) => console.error(JSON.stringify({ level: "error", msg: "ingest job failed", id: job?.id, err: err.message })));

// Scheduler: every minute enqueue sources whose scheduled re-crawl is due (change detection is in processSource).
const ingestQueue = new Queue("ingest", { connection, defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 500, removeOnFail: 1000 } });
const system = new Queue("system", { connection });
const sched = new Worker("system", async (job) => {
  if (job.name === "purge-retention") {
    const rows = (await db.execute(sql`SELECT ws_id, removed FROM purge_retention()`)) as unknown as { ws_id: string; removed: number }[];
    log({ msg: "retention purge", workspaces: rows.length, conversations: rows.reduce((n, r) => n + Number(r.removed), 0) });
    return;
  }
  const due = (await db.execute(sql`SELECT source_id, ws_id FROM due_sources(50)`)) as unknown as { source_id: string; ws_id: string }[];
  for (const d of due) {
    await ingestQueue.add("ingest", { workspaceId: d.ws_id, sourceId: d.source_id }, { jobId: `recrawl-${d.source_id}-${Math.floor(Date.now() / 60000)}` });
  }
  if (due.length) log({ msg: "scheduled recrawls", count: due.length });
}, { connection });
sched.on("failed", (_j, err) => console.error(JSON.stringify({ level: "error", msg: "scheduler failed", err: err.message })));
// Webhook delivery loop: claim + attempt due deliveries every few seconds (retries/backoff are persisted in the DB).
const hookTimer = setInterval(() => { runDueDeliveries({ db, masterKey }).catch((e) => console.error(JSON.stringify({ level: "error", msg: "webhook tick failed", err: String(e) }))); }, 5000);
await system.add("purge-retention", {}, { repeat: { every: 6 * 3600_000 }, jobId: "purge-retention" });
await system.add("scan-due-sources", {}, { repeat: { every: 60_000 }, jobId: "scan-due-sources" });
log({ msg: "worker started", embedder: embedder.name });

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(hookTimer);
  await Promise.allSettled([ingest.close(), sched.close()]); // waits for in-flight jobs
  await Promise.allSettled([ingestQueue.close(), system.close(), close()]);
  connection.disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

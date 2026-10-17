import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

// Phase 1 skeleton: proves queue wiring, retries/backoff, dead-letter retention and graceful shutdown.
// Real processors (ingestion, etc.) arrive in Phase 2.
const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is required");
const connection = new Redis(url, { maxRetriesPerRequest: null });

export const QUEUES = { system: "system" } as const;

const worker = new Worker(
  QUEUES.system,
  async (job) => {
    console.log(JSON.stringify({ level: "info", msg: "job", id: job.id, name: job.name }));
  },
  { connection, concurrency: 5 },
);
worker.on("failed", (job, err) => console.error(JSON.stringify({ level: "error", msg: "job failed", id: job?.id, err: err.message })));

const queue = new Queue(QUEUES.system, {
  connection,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: false },
});
await queue.add("heartbeat", {}, { repeat: { every: 60_000 }, jobId: "heartbeat" });
console.log(JSON.stringify({ level: "info", msg: "worker started" }));

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await worker.close(); // waits for in-flight jobs
  await queue.close();
  connection.disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

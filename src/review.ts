import { Queue, Worker } from "bullmq";
import type { Ledger } from "./ledger";

// Redis is a wake-up mechanism only. Undelivered work is discoverable in SQL after a restart.
export async function reviewer(bank: Ledger, url?: string) {
  if (!url) return { notify: () => bank.reconcile(), close: async () => {} };
  const redis = new URL(url);
  const connection = {
    host: redis.hostname,
    port: Number(redis.port || 6379),
    password: redis.password || undefined,
  };
  const name = "lumen-review";
  const queue = new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  const worker = new Worker(name, async () => bank.reconcile(), { connection });
  worker.on("failed", () =>
    console.warn("Reconciliation failed, retry scheduled"),
  );
  worker.on("error", () => console.warn("Review worker waiting for Redis"));
  queue.on("error", () => console.warn("Review queue waiting for Redis"));
  let running = false;
  async function notify() {
    if (running) return;
    running = true;
    try {
      const seq = await bank.pending();
      if (seq)
        await queue.add("reconcile", { seq }, { jobId: "review-" + seq });
    } catch {
      console.warn("Review deferred, SQL journal retained");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(notify, 3000);
  timer.unref();
  void notify();
  return {
    notify: async () => {
      void notify();
    },
    close: async () => {
      clearInterval(timer);
      await worker.close();
      await queue.close();
    },
  };
}

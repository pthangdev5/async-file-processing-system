import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { createPool, waitForDatabase, ensureSchema, createRepository } from '../db.js';
import { createQueueClient } from '../queue.js';
import { createStorage } from '../storage.js';
import { processFileJob } from '../processor.js';

export async function handleJobMessage(payload, { repo, storage }) {
  const { jobId } = payload || {};
  if (!jobId) {
    console.warn('[worker] skipping message without jobId:', payload);
    return;
  }

  const job = await repo.getJobById(jobId);
  if (!job) {
    console.warn(`[worker] job ${jobId} not found in database, skipping`);
    return;
  }

  console.log(`[worker] starting job ${job.id} (${job.operation}) for file ${job.file_id}`);
  await repo.markJobProcessing(job.id);

  try {
    const file = await repo.getFileById(job.file_id);
    if (!file) {
      throw new Error(`Source file ${job.file_id} not found`);
    }

    const result = await processFileJob({ job, file, storage });
    await repo.markJobCompleted(job.id, result);
    console.log(
      `[worker] completed job ${job.id} -> ${result.resultPath} (${result.resultSizeBytes} bytes)`
    );
  } catch (err) {
    const message = err?.message || String(err);
    console.error(`[worker] failed job ${job.id}:`, message);
    await repo.markJobFailed(job.id, message);
  }
}

async function main() {
  const storage = createStorage(config.storageRoot);
  await storage.ensureDirs();

  const pool = createPool(config.databaseUrl);
  await waitForDatabase(pool);
  await ensureSchema(pool);
  const repo = createRepository(pool);

  const queue = await createQueueClient({
    url: config.rabbitmqUrl,
    queueName: config.rabbitmqQueue,
  });

  console.log(`[worker] listening on RabbitMQ queue "${queue.queueName}" (prefetch=${config.workerPrefetch})`);

  await queue.consumeJobs((payload) => handleJobMessage(payload, { repo, storage }), {
    prefetch: config.workerPrefetch,
  });

  const shutdown = async (signal) => {
    console.log(`[worker] received ${signal}, shutting down...`);
    await queue.close().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  main().catch((err) => {
    console.error('[worker] fatal startup error:', err);
    process.exit(1);
  });
}

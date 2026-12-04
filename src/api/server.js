import { config } from '../config.js';
import { createPool, waitForDatabase, ensureSchema, createRepository } from '../db.js';
import { createQueueClient } from '../queue.js';
import { createStorage } from '../storage.js';
import { createApp } from './app.js';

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

  const app = createApp({ repo, queue, storage });
  const server = app.listen(config.port, () => {
    console.log(`[api] File API listening on http://localhost:${config.port}`);
    console.log(`[api] RabbitMQ queue: ${queue.queueName}`);
  });

  const shutdown = async (signal) => {
    console.log(`[api] received ${signal}, shutting down...`);
    server.close(async () => {
      await queue.close().catch(() => {});
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[api] fatal startup error:', err);
  process.exit(1);
});

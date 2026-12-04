import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const storageRoot = path.resolve(process.env.STORAGE_ROOT || './storage');

export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://postgres:postgres@localhost:5432/file_processor',
  rabbitmqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  rabbitmqQueue: process.env.RABBITMQ_QUEUE || 'file_processing_jobs',
  storageRoot,
  uploadsDir: path.join(storageRoot, 'uploads'),
  resultsDir: path.join(storageRoot, 'results'),
  maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_MB || 50) * 1024 * 1024,
  workerPrefetch: Number(process.env.WORKER_PREFETCH || 1),
};

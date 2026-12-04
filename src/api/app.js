import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { createFilesRouter } from './routes/files.js';
import { createJobsRouter } from './routes/jobs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../../public');

export function createApp({ repo, queue, storage }) {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.static(publicDir));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'file-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/files', createFilesRouter({ repo, storage }));
  app.use('/jobs', createJobsRouter({ repo, queue }));

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.message });
    }
    console.error('[api] error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

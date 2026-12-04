import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { config } from '../../config.js';

function sanitizeFilename(name) {
  return path.basename(name || 'file').replace(/[^\w.\-\u00C0-\u1EF9 ]+/g, '_');
}

function formatFileRecord(row) {
  return {
    id: row.id,
    originalName: row.original_name,
    storedName: row.stored_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    storagePath: row.storage_path,
    createdAt: row.created_at,
  };
}

export function createFilesRouter({ repo, storage }) {
  const router = Router();

  const diskStorage = multer.diskStorage({
    destination(_req, _file, cb) {
      storage
        .ensureDirs()
        .then(() => cb(null, storage.uploadsDir))
        .catch(cb);
    },
    filename(req, file, cb) {
      const id = uuidv4();
      req._generatedFileId = id;
      const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 16);
      cb(null, `${id}${ext}`);
    },
  });

  const upload = multer({
    storage: diskStorage,
    limits: { fileSize: config.maxFileSizeBytes },
  });

  // POST /files - Upload a new file to storage and register in DB
  router.post('/', upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: 'Missing file. Send multipart/form-data with field name "file".',
        });
      }

      const fileId = req._generatedFileId || uuidv4();
      const originalName = sanitizeFilename(req.file.originalname);
      const storagePath = storage.toRelative(req.file.path);

      const record = await repo.createFile({
        id: fileId,
        originalName,
        storedName: req.file.filename,
        mimeType: req.file.mimetype || 'application/octet-stream',
        sizeBytes: req.file.size,
        storagePath,
      });

      return res.status(201).json({
        message: 'File uploaded successfully',
        file: formatFileRecord(record),
      });
    } catch (err) {
      if (req.file?.path) {
        await fsp.unlink(req.file.path).catch(() => {});
      }
      return next(err);
    }
  });

  // GET /files - List uploaded files
  router.get('/', async (req, res, next) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const rows = await repo.listFiles({ limit, offset });
      return res.json({
        count: rows.length,
        files: rows.map(formatFileRecord),
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /files/:id - Get file metadata
  router.get('/:id', async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) {
        return res.status(400).json({ error: 'Invalid file id format (expected UUID)' });
      }
      const record = await repo.getFileById(req.params.id);
      if (!record) {
        return res.status(404).json({ error: 'File not found' });
      }
      return res.json({ file: formatFileRecord(record) });
    } catch (err) {
      return next(err);
    }
  });

  // GET /files/:id/result - Download or preview processed result
  router.get('/:id/result', async (req, res, next) => {
    try {
      const fileId = req.params.id;
      const jobId = req.query.jobId ? String(req.query.jobId) : null;

      if (!isUuid(fileId)) {
        return res.status(400).json({ error: 'Invalid file id format (expected UUID)' });
      }
      if (jobId && !isUuid(jobId)) {
        return res.status(400).json({ error: 'Invalid jobId format (expected UUID)' });
      }

      const file = await repo.getFileById(fileId);
      if (!file) {
        return res.status(404).json({ error: 'File not found' });
      }

      const job = await repo.getLatestCompletedJobForFile(fileId, jobId);
      if (!job) {
        return res.status(404).json({
          error: jobId
            ? 'Job not found for this file'
            : 'No completed processing result found for this file',
        });
      }

      if (job.status !== 'Completed' || !job.result_path) {
        return res.status(409).json({
          error: `Result is not ready (current job status: ${job.status})`,
          jobId: job.id,
          status: job.status,
        });
      }

      const fullPath = storage.resolveRelative(job.result_path);
      try {
        await fsp.access(fullPath, fs.constants.R_OK);
      } catch {
        return res.status(404).json({ error: 'Result file missing from storage' });
      }

      const stat = await fsp.stat(fullPath);
      const inline = req.query.inline === '1' || req.query.inline === 'true';
      const downloadName = sanitizeFilename(job.result_filename || path.basename(fullPath));

      res.setHeader('Content-Type', job.result_mime_type || 'application/octet-stream');
      res.setHeader('Content-Length', stat.size);
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${downloadName}"`
      );
      res.setHeader('X-Job-Id', job.id);

      const stream = fs.createReadStream(fullPath);
      stream.on('error', next);
      stream.pipe(res);
      return undefined;
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

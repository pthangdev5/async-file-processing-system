import { Router } from 'express';
import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ALLOWED_OPERATIONS } from '../../processor.js';

const ALLOWED_STATUSES = ['Pending', 'Processing', 'Completed', 'Failed'];

function formatJobRecord(row) {
  const result =
    row.status === 'Completed' && row.result_path
      ? {
          path: row.result_path,
          filename: row.result_filename,
          mimeType: row.result_mime_type,
          sizeBytes: row.result_size_bytes != null ? Number(row.result_size_bytes) : null,
          downloadUrl: `/files/${row.file_id}/result?jobId=${row.id}`,
          previewUrl: `/files/${row.file_id}/result?jobId=${row.id}&inline=1`,
        }
      : null;

  return {
    id: row.id,
    fileId: row.file_id,
    file: row.file_original_name
      ? {
          originalName: row.file_original_name,
          mimeType: row.file_mime_type,
          sizeBytes: row.file_size_bytes != null ? Number(row.file_size_bytes) : null,
        }
      : undefined,
    operation: row.operation,
    options: row.options || {},
    status: row.status,
    result,
    errorMessage: row.error_message || null,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
  };
}

export function createJobsRouter({ repo, queue }) {
  const router = Router();

  // POST /jobs - Create a processing job and publish to RabbitMQ
  router.post('/', async (req, res, next) => {
    try {
      const { fileId, operation, options = {} } = req.body || {};

      if (!fileId || !isUuid(String(fileId))) {
        return res.status(400).json({ error: 'Valid fileId (UUID) is required' });
      }

      if (!operation || !ALLOWED_OPERATIONS.includes(operation)) {
        return res.status(400).json({
          error: `Invalid operation. Allowed: ${ALLOWED_OPERATIONS.join(', ')}`,
        });
      }

      if (options !== null && typeof options !== 'object') {
        return res.status(400).json({ error: 'options must be a JSON object' });
      }

      const file = await repo.getFileById(fileId);
      if (!file) {
        return res.status(404).json({ error: 'File not found' });
      }

      const jobId = uuidv4();
      const job = await repo.createJob({
        id: jobId,
        fileId,
        operation,
        options: options || {},
      });

      try {
        await queue.publishJob({
          jobId: job.id,
          fileId: job.file_id,
          operation: job.operation,
          options: job.options,
        });
      } catch (pubErr) {
        await repo.markJobFailed(job.id, `Queue publish failed: ${pubErr.message}`);
        return res.status(503).json({
          error: 'Failed to enqueue job into RabbitMQ',
          jobId: job.id,
        });
      }

      return res.status(201).json({
        message: 'Job created and queued for processing',
        job: formatJobRecord({
          ...job,
          file_original_name: file.original_name,
          file_mime_type: file.mime_type,
          file_size_bytes: file.size_bytes,
        }),
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /jobs - List all jobs (optional filters: status, fileId, limit, offset)
  router.get('/', async (req, res, next) => {
    try {
      const status = req.query.status ? String(req.query.status) : undefined;
      const fileId = req.query.fileId ? String(req.query.fileId) : undefined;

      if (status && !ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({
          error: `Invalid status filter. Allowed: ${ALLOWED_STATUSES.join(', ')}`,
        });
      }
      if (fileId && !isUuid(fileId)) {
        return res.status(400).json({ error: 'Invalid fileId filter (expected UUID)' });
      }

      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const rows = await repo.listJobs({ status, fileId, limit, offset });
      return res.json({
        count: rows.length,
        jobs: rows.map(formatJobRecord),
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /jobs/:id - Get single job status & result info
  router.get('/:id', async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) {
        return res.status(400).json({ error: 'Invalid job id format (expected UUID)' });
      }
      const row = await repo.getJobById(req.params.id);
      if (!row) {
        return res.status(404).json({ error: 'Job not found' });
      }
      return res.json({ job: formatJobRecord(row) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

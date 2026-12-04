import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createPool(connectionString = config.databaseUrl) {
  return new Pool({ connectionString });
}

export async function waitForDatabase(pool, { retries = 20, delayMs = 1500 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function ensureSchema(pool) {
  const initSqlPath = path.resolve(__dirname, '../../db/init.sql');
  const sql = await fs.readFile(initSqlPath, 'utf8');
  await pool.query(sql);
}

export function createRepository(pool) {
  return {
    async createFile({ id, originalName, storedName, mimeType, sizeBytes, storagePath }) {
      const { rows } = await pool.query(
        `INSERT INTO files (id, original_name, stored_name, mime_type, size_bytes, storage_path)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [id, originalName, storedName, mimeType, sizeBytes, storagePath]
      );
      return rows[0];
    },

    async getFileById(id) {
      const { rows } = await pool.query('SELECT * FROM files WHERE id = $1', [id]);
      return rows[0] || null;
    },

    async listFiles({ limit = 50, offset = 0 } = {}) {
      const { rows } = await pool.query(
        'SELECT * FROM files ORDER BY created_at DESC LIMIT $1 OFFSET $2',
        [limit, offset]
      );
      return rows;
    },

    async createJob({ id, fileId, operation, options = {} }) {
      const { rows } = await pool.query(
        `INSERT INTO jobs (id, file_id, operation, options, status)
         VALUES ($1, $2, $3, $4::jsonb, 'Pending')
         RETURNING *`,
        [id, fileId, operation, JSON.stringify(options)]
      );
      return rows[0];
    },

    async getJobById(id) {
      const { rows } = await pool.query(
        `SELECT j.*,
                f.original_name AS file_original_name,
                f.mime_type AS file_mime_type,
                f.size_bytes AS file_size_bytes,
                f.storage_path AS file_storage_path
         FROM jobs j
         JOIN files f ON f.id = j.file_id
         WHERE j.id = $1`,
        [id]
      );
      return rows[0] || null;
    },

    async listJobs({ status, fileId, limit = 50, offset = 0 } = {}) {
      const conditions = [];
      const values = [];

      if (status) {
        values.push(status);
        conditions.push(`j.status = $${values.length}`);
      }
      if (fileId) {
        values.push(fileId);
        conditions.push(`j.file_id = $${values.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      values.push(limit, offset);

      const { rows } = await pool.query(
        `SELECT j.*,
                f.original_name AS file_original_name,
                f.mime_type AS file_mime_type,
                f.size_bytes AS file_size_bytes
         FROM jobs j
         JOIN files f ON f.id = j.file_id
         ${whereClause}
         ORDER BY j.created_at DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values
      );
      return rows;
    },

    async markJobProcessing(id) {
      const { rows } = await pool.query(
        `UPDATE jobs
         SET status = 'Processing',
             started_at = NOW(),
             updated_at = NOW(),
             error_message = NULL
         WHERE id = $1
         RETURNING *`,
        [id]
      );
      return rows[0] || null;
    },

    async markJobCompleted(id, { resultPath, resultFilename, resultMimeType, resultSizeBytes }) {
      const { rows } = await pool.query(
        `UPDATE jobs
         SET status = 'Completed',
             result_path = $2,
             result_filename = $3,
             result_mime_type = $4,
             result_size_bytes = $5,
             completed_at = NOW(),
             updated_at = NOW(),
             error_message = NULL
         WHERE id = $1
         RETURNING *`,
        [id, resultPath, resultFilename, resultMimeType, resultSizeBytes]
      );
      return rows[0] || null;
    },

    async markJobFailed(id, errorMessage) {
      const { rows } = await pool.query(
        `UPDATE jobs
         SET status = 'Failed',
             error_message = $2,
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id, String(errorMessage).slice(0, 2000)]
      );
      return rows[0] || null;
    },

    async getLatestCompletedJobForFile(fileId, jobId = null) {
      if (jobId) {
        const { rows } = await pool.query(
          `SELECT * FROM jobs
           WHERE id = $1 AND file_id = $2
           LIMIT 1`,
          [jobId, fileId]
        );
        return rows[0] || null;
      }

      const { rows } = await pool.query(
        `SELECT * FROM jobs
         WHERE file_id = $1 AND status = 'Completed'
         ORDER BY completed_at DESC NULLS LAST, created_at DESC
         LIMIT 1`,
        [fileId]
      );
      return rows[0] || null;
    },
  };
}

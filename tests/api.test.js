import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createStorage } from '../src/storage.js';
import { createApp } from '../src/api/app.js';
import { handleJobMessage } from '../src/worker/index.js';

function createInMemoryRepo() {
  const files = new Map();
  const jobs = new Map();

  return {
    async createFile({ id, originalName, storedName, mimeType, sizeBytes, storagePath }) {
      const row = {
        id,
        original_name: originalName,
        stored_name: storedName,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        storage_path: storagePath,
        created_at: new Date().toISOString(),
      };
      files.set(id, row);
      return row;
    },
    async getFileById(id) {
      return files.get(id) || null;
    },
    async listFiles() {
      return [...files.values()].reverse();
    },
    async createJob({ id, fileId, operation, options = {} }) {
      const now = new Date().toISOString();
      const row = {
        id,
        file_id: fileId,
        operation,
        options,
        status: 'Pending',
        result_path: null,
        result_filename: null,
        result_mime_type: null,
        result_size_bytes: null,
        error_message: null,
        created_at: now,
        started_at: null,
        completed_at: null,
        updated_at: now,
      };
      jobs.set(id, row);
      return row;
    },
    async getJobById(id) {
      const job = jobs.get(id);
      if (!job) return null;
      const file = files.get(job.file_id);
      return {
        ...job,
        file_original_name: file?.original_name,
        file_mime_type: file?.mime_type,
        file_size_bytes: file?.size_bytes,
      };
    },
    async listJobs({ status, fileId } = {}) {
      let arr = [...jobs.values()].reverse();
      if (status) arr = arr.filter((j) => j.status === status);
      if (fileId) arr = arr.filter((j) => j.file_id === fileId);
      return arr.map((j) => {
        const file = files.get(j.file_id);
        return {
          ...j,
          file_original_name: file?.original_name,
          file_mime_type: file?.mime_type,
          file_size_bytes: file?.size_bytes,
        };
      });
    },
    async markJobProcessing(id) {
      const job = jobs.get(id);
      job.status = 'Processing';
      job.started_at = new Date().toISOString();
      job.updated_at = job.started_at;
      return job;
    },
    async markJobCompleted(id, { resultPath, resultFilename, resultMimeType, resultSizeBytes }) {
      const job = jobs.get(id);
      job.status = 'Completed';
      job.result_path = resultPath;
      job.result_filename = resultFilename;
      job.result_mime_type = resultMimeType;
      job.result_size_bytes = resultSizeBytes;
      job.completed_at = new Date().toISOString();
      job.updated_at = job.completed_at;
      return job;
    },
    async markJobFailed(id, errorMessage) {
      const job = jobs.get(id);
      job.status = 'Failed';
      job.error_message = errorMessage;
      job.completed_at = new Date().toISOString();
      job.updated_at = job.completed_at;
      return job;
    },
    async getLatestCompletedJobForFile(fileId, jobId = null) {
      if (jobId) {
        const job = jobs.get(jobId);
        return job && job.file_id === fileId ? job : null;
      }
      return (
        [...jobs.values()]
          .reverse()
          .find((j) => j.file_id === fileId && j.status === 'Completed') || null
      );
    },
  };
}

test('End-to-end API + Worker flow: upload -> create job -> process -> fetch status -> download result', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'afp-api-test-'));
  const storage = createStorage(tmpDir);
  await storage.ensureDirs();

  const repo = createInMemoryRepo();
  const published = [];
  const queue = {
    async publishJob(payload) {
      published.push(payload);
    },
  };

  const app = createApp({ repo, queue, storage });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. POST /files
    const pngBuffer = await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 20, g: 180, b: 140 } },
    })
      .png()
      .toBuffer();

    const form = new FormData();
    form.append('file', new Blob([pngBuffer], { type: 'image/png' }), 'avatar.png');

    const uploadRes = await fetch(`${baseUrl}/files`, { method: 'POST', body: form });
    assert.equal(uploadRes.status, 201);
    const uploadJson = await uploadRes.json();
    const fileId = uploadJson.file.id;
    assert.ok(fileId);

    // 2. POST /jobs
    const createJobRes = await fetch(`${baseUrl}/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileId,
        operation: 'thumbnail',
        options: { width: 120, height: 120 },
      }),
    });
    assert.equal(createJobRes.status, 201);
    const createJobJson = await createJobRes.json();
    const jobId = createJobJson.job.id;
    assert.equal(createJobJson.job.status, 'Pending');
    assert.equal(published.length, 1);
    assert.equal(published[0].jobId, jobId);

    // 3. Simulate RabbitMQ worker delivering the queued job
    await handleJobMessage(published[0], { repo, storage });

    // 4. GET /jobs/:id
    const jobDetailRes = await fetch(`${baseUrl}/jobs/${jobId}`);
    assert.equal(jobDetailRes.status, 200);
    const jobDetailJson = await jobDetailRes.json();
    assert.equal(jobDetailJson.job.status, 'Completed');
    assert.equal(jobDetailJson.job.result.mimeType, 'image/webp');

    // 5. GET /jobs?status=Completed
    const listRes = await fetch(`${baseUrl}/jobs?status=Completed`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.count, 1);
    assert.equal(listJson.jobs[0].id, jobId);

    // 6. GET /files/:id/result
    const resultRes = await fetch(`${baseUrl}/files/${fileId}/result`);
    assert.equal(resultRes.status, 200);
    assert.equal(resultRes.headers.get('content-type'), 'image/webp');
    const resultBytes = Buffer.from(await resultRes.arrayBuffer());
    const meta = await sharp(resultBytes).metadata();
    assert.equal(meta.width, 120);
    assert.equal(meta.height, 120);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Worker marks job as Failed when invalid image is sent to thumbnail', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'afp-fail-test-'));
  const storage = createStorage(tmpDir);
  await storage.ensureDirs();

  const repo = createInMemoryRepo();
  const txtPath = path.join(storage.uploadsDir, 'not-an-image.txt');
  await fs.writeFile(txtPath, 'plain text content', 'utf8');

  const fileId = '11111111-1111-4111-8111-111111111111';
  const jobId = '22222222-2222-4222-8222-222222222222';
  await repo.createFile({
    id: fileId,
    originalName: 'notes.txt',
    storedName: 'not-an-image.txt',
    mimeType: 'text/plain',
    sizeBytes: 18,
    storagePath: storage.toRelative(txtPath),
  });
  await repo.createJob({ id: jobId, fileId, operation: 'thumbnail' });

  await handleJobMessage({ jobId }, { repo, storage });

  const failedJob = await repo.getJobById(jobId);
  assert.equal(failedJob.status, 'Failed');
  assert.ok(failedJob.error_message && failedJob.error_message.length > 0);

  await fs.rm(tmpDir, { recursive: true, force: true });
});

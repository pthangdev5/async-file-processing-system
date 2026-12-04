import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createStorage } from '../src/storage.js';
import { processFileJob } from '../src/processor.js';

async function withTempStorage(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'afp-proc-test-'));
  const storage = createStorage(dir);
  await storage.ensureDirs();
  try {
    await fn(storage);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test('processFileJob - thumbnail creates resized webp image', async () => {
  await withTempStorage(async (storage) => {
    const srcPath = path.join(storage.uploadsDir, 'sample.png');
    await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 40, g: 120, b: 220 } },
    })
      .png()
      .toFile(srcPath);

    const result = await processFileJob({
      job: { id: 'job-thumb-1', operation: 'thumbnail', options: { width: 160, height: 120 } },
      file: {
        id: 'file-1',
        original_name: 'photo.png',
        stored_name: 'sample.png',
        storage_path: storage.toRelative(srcPath),
      },
      storage,
    });

    assert.equal(result.resultMimeType, 'image/webp');
    assert.equal(result.resultFilename, 'photo_thumb_160x120.webp');
    assert.ok(result.resultSizeBytes > 0);

    const meta = await sharp(storage.resolveRelative(result.resultPath)).metadata();
    assert.equal(meta.width, 160);
    assert.equal(meta.height, 120);
    assert.equal(meta.format, 'webp');
  });
});

test('processFileJob - convert changes PNG to JPEG', async () => {
  await withTempStorage(async (storage) => {
    const srcPath = path.join(storage.uploadsDir, 'banner.png');
    await sharp({
      create: { width: 200, height: 100, channels: 3, background: { r: 220, g: 80, b: 60 } },
    })
      .png()
      .toFile(srcPath);

    const result = await processFileJob({
      job: {
        id: 'job-conv-1',
        operation: 'convert',
        options: { targetFormat: 'jpeg', quality: 80 },
      },
      file: {
        id: 'file-2',
        original_name: 'banner.png',
        stored_name: 'banner.png',
        storage_path: storage.toRelative(srcPath),
      },
      storage,
    });

    assert.equal(result.resultMimeType, 'image/jpeg');
    assert.equal(result.resultFilename, 'banner.jpg');

    const meta = await sharp(storage.resolveRelative(result.resultPath)).metadata();
    assert.equal(meta.format, 'jpeg');
  });
});

test('processFileJob - compress archives arbitrary file to ZIP', async () => {
  await withTempStorage(async (storage) => {
    const srcPath = path.join(storage.uploadsDir, 'report.txt');
    await fs.writeFile(srcPath, 'Hello async file processing! '.repeat(500), 'utf8');

    const result = await processFileJob({
      job: { id: 'job-zip-1', operation: 'compress', options: {} },
      file: {
        id: 'file-3',
        original_name: 'report.txt',
        stored_name: 'report.txt',
        storage_path: storage.toRelative(srcPath),
      },
      storage,
    });

    assert.equal(result.resultMimeType, 'application/zip');
    assert.equal(result.resultFilename, 'report.zip');
    assert.ok(result.resultSizeBytes > 0);

    const header = await fs.readFile(storage.resolveRelative(result.resultPath));
    // ZIP magic bytes: PK\x03\x04
    assert.equal(header[0], 0x50);
    assert.equal(header[1], 0x4b);
  });
});

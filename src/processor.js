import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import archiver from 'archiver';

sharp.cache(false);

export const ALLOWED_OPERATIONS = ['thumbnail', 'convert', 'compress'];

const FORMAT_META = {
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  jpg: { ext: '.jpg', mime: 'image/jpeg', sharpFormat: 'jpeg' },
  png: { ext: '.png', mime: 'image/png' },
  webp: { ext: '.webp', mime: 'image/webp' },
  avif: { ext: '.avif', mime: 'image/avif' },
};

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function stripExtension(filename) {
  const base = path.basename(filename);
  const ext = path.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

async function compressToZip(inputPath, entryName, outputPath) {
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    archive.file(inputPath, { name: entryName });
    archive.finalize();
  });
}

export async function processFileJob({ job, file, storage }) {
  await storage.ensureDirs();

  const inputPath = storage.resolveRelative(file.storage_path);
  await fsp.access(inputPath, fs.constants.R_OK);

  const baseName = stripExtension(file.original_name || file.stored_name || file.id);
  const options = job.options || {};

  if (job.operation === 'thumbnail') {
    const width = clampInt(options.width, 32, 2048, 300);
    const height = clampInt(options.height, 32, 2048, 300);
    const fit = ['cover', 'contain', 'inside', 'fill'].includes(options.fit)
      ? options.fit
      : 'cover';

    const resultFilename = `${baseName}_thumb_${width}x${height}.webp`;
    const storedResultName = `${job.id}_thumb.webp`;
    const outputPath = path.join(storage.resultsDir, storedResultName);

    await sharp(inputPath)
      .rotate()
      .resize({ width, height, fit, withoutEnlargement: false })
      .webp({ quality: clampInt(options.quality, 10, 100, 82) })
      .toFile(outputPath);

    const stat = await fsp.stat(outputPath);
    return {
      resultPath: storage.toRelative(outputPath),
      resultFilename,
      resultMimeType: 'image/webp',
      resultSizeBytes: stat.size,
    };
  }

  if (job.operation === 'convert') {
    const rawFormat = String(options.targetFormat || 'webp').toLowerCase();
    const meta = FORMAT_META[rawFormat];
    if (!meta) {
      throw new Error(
        `Unsupported targetFormat "${rawFormat}". Allowed: jpeg, png, webp, avif`
      );
    }

    const sharpFormat = meta.sharpFormat || rawFormat;
    const quality = clampInt(options.quality, 10, 100, 85);
    const resultFilename = `${baseName}${meta.ext}`;
    const storedResultName = `${job.id}_converted${meta.ext}`;
    const outputPath = path.join(storage.resultsDir, storedResultName);

    const pipeline = sharp(inputPath).rotate();
    if (sharpFormat === 'png') {
      pipeline.png({ compressionLevel: 9 });
    } else {
      pipeline[sharpFormat]({ quality });
    }

    await pipeline.toFile(outputPath);

    const stat = await fsp.stat(outputPath);
    return {
      resultPath: storage.toRelative(outputPath),
      resultFilename,
      resultMimeType: meta.mime,
      resultSizeBytes: stat.size,
    };
  }

  if (job.operation === 'compress') {
    const resultFilename = `${baseName}.zip`;
    const storedResultName = `${job.id}.zip`;
    const outputPath = path.join(storage.resultsDir, storedResultName);

    await compressToZip(inputPath, file.original_name || path.basename(inputPath), outputPath);

    const stat = await fsp.stat(outputPath);
    return {
      resultPath: storage.toRelative(outputPath),
      resultFilename,
      resultMimeType: 'application/zip',
      resultSizeBytes: stat.size,
    };
  }

  throw new Error(`Unsupported operation "${job.operation}"`);
}

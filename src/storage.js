import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

export function createStorage(storageRoot = config.storageRoot) {
  const root = path.resolve(storageRoot);
  const uploadsDir = path.join(root, 'uploads');
  const resultsDir = path.join(root, 'results');

  return {
    root,
    uploadsDir,
    resultsDir,

    async ensureDirs() {
      await fs.mkdir(uploadsDir, { recursive: true });
      await fs.mkdir(resultsDir, { recursive: true });
    },

    resolveRelative(relPath) {
      const fullPath = path.resolve(root, relPath);
      if (!fullPath.startsWith(root + path.sep) && fullPath !== root) {
        throw new Error('Invalid storage path outside storage root');
      }
      return fullPath;
    },

    toRelative(fullPath) {
      const rel = path.relative(root, path.resolve(fullPath));
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('Path is outside storage root');
      }
      return rel.split(path.sep).join('/');
    },
  };
}

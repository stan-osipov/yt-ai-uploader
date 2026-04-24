import { readdir, stat, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, extname } from 'node:path';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm']);
const CHUNK_SIZE = 1024 * 1024; // 1MB

async function hashVideo(filePath) {
  const hash = createHash('sha256');
  const fileHandle = await open(filePath, 'r');
  const { size } = await fileHandle.stat();

  // Read first 1MB
  const firstChunk = Buffer.alloc(Math.min(CHUNK_SIZE, size));
  await fileHandle.read(firstChunk, 0, firstChunk.length, 0);
  hash.update(firstChunk);

  // Read last 1MB (if file is large enough that it's different from first chunk)
  if (size > CHUNK_SIZE) {
    const lastChunk = Buffer.alloc(Math.min(CHUNK_SIZE, size));
    await fileHandle.read(lastChunk, 0, lastChunk.length, Math.max(0, size - CHUNK_SIZE));
    hash.update(lastChunk);
  }

  // Include file size for extra dedup safety
  hash.update(String(size));

  await fileHandle.close();
  return hash.digest('hex');
}

export async function discoverVideos(folder, state = {}) {
  const entries = await readdir(folder);
  const videos = [];

  for (const entry of entries) {
    const ext = extname(entry).toLowerCase();
    if (!VIDEO_EXTS.has(ext)) continue;

    const filePath = join(folder, entry);
    const info = await stat(filePath);
    if (!info.isFile()) continue;

    const hash = await hashVideo(filePath);
    if (state[hash]) continue; // already uploaded

    videos.push({ path: filePath, hash, filename: entry });
  }

  return videos;
}

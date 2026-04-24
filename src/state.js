import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const STATE_PATH = 'state.json';

export async function loadState() {
  if (!existsSync(STATE_PATH)) return {};
  const raw = await readFile(STATE_PATH, 'utf8');
  return JSON.parse(raw);
}

export async function saveState(state) {
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2));
}

export async function markUploaded(state, hash, info) {
  state[hash] = { ...info, uploadedAt: new Date().toISOString() };
  await saveState(state);
}

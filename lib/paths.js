// Centralized path helpers for ~/.recast-studio/* — keep one source of truth
// so every subsystem (brand cache, tts model cache, traces) uses the same root.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const ROOT = path.join(os.homedir(), '.recast-studio');
export const BRANDS_DIR = path.join(ROOT, 'brands');
export const MODELS_DIR = path.join(ROOT, 'models');
export const TRACES_DIR = path.join(ROOT, 'traces');

export function ensureDirs() {
  for (const d of [ROOT, BRANDS_DIR, MODELS_DIR, TRACES_DIR]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

export function brandDir(domain) {
  return path.join(BRANDS_DIR, domain);
}

export function brandJsonPath(domain) {
  return path.join(BRANDS_DIR, `${domain}.json`);
}

export function domainFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'unknown';
  }
}

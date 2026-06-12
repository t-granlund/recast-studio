import fs from 'node:fs';
import { chromium } from 'playwright';
import { scriptedDrive } from '../lib/autodrive.js';

const actions = JSON.parse(fs.readFileSync('scripted-runs/delta-crown/actions.json', 'utf8'));
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  recordVideo: { dir: 'output/', size: { width: 1920, height: 1080 } },
});
await context.tracing.start({ screenshots: true, snapshots: true });
const page = await context.newPage();
const t0 = Date.now();
try {
  await scriptedDrive({ actions: actions.actions, page });
} finally {
  await context.tracing.stop({ path: 'output/delta-crown.zip' });
  await context.close();
  await browser.close();
}
console.log('drive duration:', ((Date.now() - t0) / 1000).toFixed(1), 's');
console.log('trace size:', fs.statSync('output/delta-crown.zip').size, 'bytes');

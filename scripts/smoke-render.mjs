import { renderMp4 } from '../lib/render.js';
await renderMp4({
  tracePath: 'output/delta-crown.zip',
  srtPath: 'scripted-runs/delta-crown/script.srt',
  audioPath: 'output/narration.wav',
  outputPath: 'output/raw.mp4',
});
console.log('Render done');

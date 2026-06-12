// Tiny ffmpeg helpers shared by overlay.js and compose/compose.js.
// (Previously duplicated character-for-character in both.)
import fs from 'node:fs';

export function pickFont() {
  const candidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
    '/usr/share/fonts/truetype/lato/Lato-Bold.ttf',
    '/usr/share/fonts/truetype/lato/Lato-Medium.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return '';
}

// ffmpeg drawtext escaping: backslash, colon, single-quote.
export function escDrawtext(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

// ffmpeg color syntax: 0xRRGGBB. Accepts "#aabbcc" or "0xaabbcc".
export function hexFf(hex) {
  if (!hex) return '0x000000';
  return '0x' + hex.replace(/^#/, '').replace(/^0x/i, '').toLowerCase();
}

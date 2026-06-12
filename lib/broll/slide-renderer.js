// slide-renderer.js — Render a slide spec to SVG → PNG → video clip.
// Uses sharp (with librsvg) for SVG→PNG, ffmpeg for PNG→mp4.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// ─── Brand defaults ───────────────────────────────────────────────────────────

const DEFAULT_BRAND = {
  bgColor: '#1A1A1A',
  accentColor: '#C9A961',
  fgColor: '#FFFFFF',
};

function resolveBrand(brand) {
  return { ...DEFAULT_BRAND, ...brand };
}

// ─── SVG helpers ──────────────────────────────────────────────────────────────

const W = 1920;
const H = 1080;
const SERIF = 'DejaVu Serif';

function escape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Wrap text into lines of at most `maxChars` characters */
function wrapText(text, maxChars) {
  const words = String(text).split(' ');
  const lines = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > maxChars) {
      if (current) lines.push(current);
      current = w;
    } else {
      current = (current + ' ' + w).trim();
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Lighten a hex color by mixing with white */
function lighten(hex, amount = 0.15) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lr = Math.round(r + (255 - r) * amount);
  const lg = Math.round(g + (255 - g) * amount);
  const lb = Math.round(b + (255 - b) * amount);
  return `#${lr.toString(16).padStart(2, '0')}${lg.toString(16).padStart(2, '0')}${lb.toString(16).padStart(2, '0')}`;
}

// ─── Slide SVG generators ─────────────────────────────────────────────────────

function svgStat({ stat, label, title }, brand) {
  const { bgColor, accentColor, fgColor } = resolveBrand(brand);
  const lightBg = lighten(bgColor, 0.08);
  const statLines = wrapText(stat ?? '', 10);
  const statY = H / 2 - (statLines.length - 1) * 110;
  const labelLines = wrapText(label ?? title ?? '', 40);

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escape(bgColor)}"/>
      <stop offset="100%" stop-color="${escape(lightBg)}"/>
    </linearGradient>
    <!-- Accent glow circle -->
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${escape(accentColor)}" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="${escape(accentColor)}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <ellipse cx="${W / 2}" cy="${H / 2}" rx="500" ry="500" fill="url(#glow)"/>
  <!-- Decorative accent line left -->
  <rect x="120" y="${H / 2 - 160}" width="6" height="320" fill="${escape(accentColor)}" rx="3"/>
  <!-- Big stat number -->
  ${statLines.map((line, i) => `
  <text x="${W / 2}" y="${statY + i * 220}"
    font-family="${SERIF}, serif"
    font-size="200"
    font-weight="bold"
    fill="${escape(accentColor)}"
    text-anchor="middle"
    dominant-baseline="central">${escape(line)}</text>`).join('')}
  <!-- Label below -->
  ${labelLines.map((line, i) => `
  <text x="${W / 2}" y="${statY + statLines.length * 220 + 30 + i * 60}"
    font-family="${SERIF}, serif"
    font-size="40"
    fill="${escape(fgColor)}"
    text-anchor="middle"
    letter-spacing="4"
    opacity="0.9">${escape(line)}</text>`).join('')}
  <!-- Bottom accent bar -->
  <rect x="760" y="${H - 80}" width="400" height="4" fill="${escape(accentColor)}" rx="2" opacity="0.7"/>
</svg>`;
}

function svgList({ title, bullets }, brand) {
  const { bgColor, accentColor, fgColor } = resolveBrand(brand);
  const lightBg = lighten(bgColor, 0.06);
  const items = (bullets ?? []).slice(0, 5);
  const startY = 260;
  const lineHeight = 100;

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escape(bgColor)}"/>
      <stop offset="100%" stop-color="${escape(lightBg)}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <!-- Left accent bar -->
  <rect x="100" y="120" width="8" height="120" fill="${escape(accentColor)}" rx="4"/>
  <!-- Title -->
  <text x="140" y="190"
    font-family="${SERIF}, serif"
    font-size="64"
    font-weight="bold"
    fill="${escape(accentColor)}"
    dominant-baseline="central">${escape(title ?? '')}</text>
  <!-- Horizontal rule -->
  <line x1="140" y1="265" x2="${W - 140}" y2="265" stroke="${escape(accentColor)}" stroke-width="2" opacity="0.4"/>
  <!-- Bullets -->
  ${items.map((item, i) => {
    const y = startY + (i + 1) * lineHeight;
    const lines = wrapText(item, 55);
    return `
  <!-- Bullet ${i + 1} -->
  <circle cx="160" cy="${y}" r="10" fill="${escape(accentColor)}" opacity="0.9"/>
  ${lines.map((line, li) => `
  <text x="200" y="${y + li * 52 - (lines.length - 1) * 26}"
    font-family="${SERIF}, serif"
    font-size="42"
    fill="${escape(fgColor)}"
    dominant-baseline="central"
    opacity="0.95">${escape(line)}</text>`).join('')}`;
  }).join('')}
  <!-- Bottom accent bar -->
  <rect x="100" y="${H - 60}" width="${W - 200}" height="3" fill="${escape(accentColor)}" rx="1.5" opacity="0.4"/>
</svg>`;
}

function svgQuote({ quote, attribution, title }, brand) {
  const { bgColor, accentColor, fgColor } = resolveBrand(brand);
  const lightBg = lighten(bgColor, 0.07);
  const quoteText = quote ?? title ?? '';
  const lines = wrapText(quoteText, 50);
  const blockH = lines.length * 72;
  const centerY = H / 2 - blockH / 2;

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escape(bgColor)}"/>
      <stop offset="100%" stop-color="${escape(lightBg)}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <!-- Giant decorative opening quote mark -->
  <text x="120" y="380"
    font-family="${SERIF}, serif"
    font-size="320"
    fill="${escape(accentColor)}"
    opacity="0.18"
    dominant-baseline="central">&#x201C;</text>
  <!-- Quote lines centered -->
  ${lines.map((line, i) => `
  <text x="${W / 2}" y="${centerY + i * 72 + 36}"
    font-family="${SERIF}, serif"
    font-size="52"
    font-style="italic"
    fill="${escape(fgColor)}"
    text-anchor="middle"
    dominant-baseline="central"
    opacity="0.95">${escape(line)}</text>`).join('')}
  <!-- Closing quote mark -->
  <text x="${W - 140}" y="${H / 2 + 200}"
    font-family="${SERIF}, serif"
    font-size="260"
    fill="${escape(accentColor)}"
    opacity="0.18"
    text-anchor="middle"
    dominant-baseline="central">&#x201D;</text>
  <!-- Attribution bottom right -->
  ${attribution ? `
  <line x1="${W - 500}" y1="${H - 160}" x2="${W - 160}" y2="${H - 160}" stroke="${escape(accentColor)}" stroke-width="2" opacity="0.5"/>
  <text x="${W - 160}" y="${H - 120}"
    font-family="${SERIF}, serif"
    font-size="28"
    fill="${escape(accentColor)}"
    text-anchor="end"
    opacity="0.85">— ${escape(attribution)}</text>` : ''}
  <!-- Bottom accent line -->
  <rect x="${W / 2 - 200}" y="${H - 70}" width="400" height="3" fill="${escape(accentColor)}" rx="1.5" opacity="0.5"/>
</svg>`;
}

function svgCallout({ title }, brand) {
  const { bgColor, accentColor, fgColor } = resolveBrand(brand);
  const lightBg = lighten(bgColor, 0.1);
  // Choose font size based on text length to avoid clipping
  const textLen = (title ?? '').length;
  let fontSize;
  let wrapChars;
  if (textLen <= 20) { fontSize = 120; wrapChars = 20; }
  else if (textLen <= 35) { fontSize = 96; wrapChars = 35; }
  else if (textLen <= 50) { fontSize = 76; wrapChars = 50; }
  else { fontSize = 60; wrapChars = 60; }
  const lines = wrapText(title ?? '', wrapChars);
  const lineSpacing = fontSize * 1.35;
  const totalH = lines.length * lineSpacing;
  const startY = H / 2 - totalH / 2;

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.6" y2="1">
      <stop offset="0%" stop-color="${escape(bgColor)}"/>
      <stop offset="100%" stop-color="${escape(lightBg)}"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="40%">
      <stop offset="0%" stop-color="${escape(accentColor)}" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="${escape(accentColor)}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  <!-- Decorative corner accents -->
  <line x1="100" y1="100" x2="200" y2="100" stroke="${escape(accentColor)}" stroke-width="4" opacity="0.6"/>
  <line x1="100" y1="100" x2="100" y2="200" stroke="${escape(accentColor)}" stroke-width="4" opacity="0.6"/>
  <line x1="${W - 100}" y1="${H - 100}" x2="${W - 200}" y2="${H - 100}" stroke="${escape(accentColor)}" stroke-width="4" opacity="0.6"/>
  <line x1="${W - 100}" y1="${H - 100}" x2="${W - 100}" y2="${H - 200}" stroke="${escape(accentColor)}" stroke-width="4" opacity="0.6"/>
  <!-- Main text -->
  ${lines.map((line, i) => `
  <text x="${W / 2}" y="${startY + i * lineSpacing + lineSpacing / 2}"
    font-family="${SERIF}, serif"
    font-size="${fontSize}"
    font-weight="bold"
    fill="${escape(fgColor)}"
    text-anchor="middle"
    dominant-baseline="central"
    letter-spacing="2">${escape(line)}</text>`).join('')}
  <!-- Accent underline -->
  <rect x="${W / 2 - 300}" y="${startY + lines.length * lineSpacing + 30}"
    width="600" height="5"
    fill="${escape(accentColor)}" rx="2.5" opacity="0.8"/>
</svg>`;
}

// ─── SVG dispatch ─────────────────────────────────────────────────────────────

/**
 * Generate an SVG string for the given slide spec.
 * @param {{ type: string, [key: string]: any }} spec
 * @param {object} brand
 * @returns {string} SVG source
 */
export function generateSVG(spec, brand) {
  switch (spec.type) {
    case 'stat':    return svgStat(spec, brand);
    case 'list':    return svgList(spec, brand);
    case 'quote':   return svgQuote(spec, brand);
    case 'callout': return svgCallout(spec, brand);
    default:        return svgCallout(spec, brand);
  }
}

// ─── SVG → PNG via sharp ──────────────────────────────────────────────────────

/**
 * Render a slide spec to a PNG file.
 * @param {object} spec - Slide spec (type, title, etc.)
 * @param {string} outPng - Destination PNG path
 * @param {object} [brand] - Optional brand object
 */
export async function renderSlide(spec, outPng, brand) {
  const { default: sharp } = await import('sharp');
  const resolvedBrand = resolveBrand(brand ?? spec.brand ?? {});
  const svg = generateSVG(spec, resolvedBrand);
  const svgBuf = Buffer.from(svg, 'utf8');
  await sharp(svgBuf)
    .png()
    .toFile(outPng);
  return outPng;
}

// ─── PNG → Video clip via ffmpeg ──────────────────────────────────────────────

/**
 * Render a PNG still image into a looping video clip.
 * @param {string} pngPath - Source PNG
 * @param {string} outMp4 - Destination MP4
 * @param {number} durationMs - Clip duration in milliseconds
 */
export function renderSlideVideo(pngPath, outMp4, durationMs) {
  const durSec = Math.max(0.5, durationMs / 1000);
  const fadeOutStart = Math.max(0, durSec - 0.5);
  const vf = `scale=1920:1080,fade=in:0:12,fade=out:st=${fadeOutStart}:d=0.5`;
  execFileSync('ffmpeg', [
    '-y',
    '-loop', '1',
    '-i', pngPath,
    '-t', String(durSec),
    '-vf', vf,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-r', '25',
    outMp4,
  ], { stdio: 'pipe' });
  return outMp4;
}

// ─── Full pipeline: spec → PNG → MP4 ─────────────────────────────────────────

/**
 * Given a slide spec, produce both a PNG and a video clip.
 * @param {object} spec
 * @param {object} brand
 * @param {object} opts
 * @param {string} opts.outDir - Directory for intermediate files
 * @param {string} opts.prefix - Filename prefix
 * @param {number} opts.durationMs - Duration for the video clip
 * @returns {Promise<{ pngPath: string, videoPath: string }>}
 */
export async function renderSlideClip(spec, brand, { outDir, prefix, durationMs = 5000 }) {
  fs.mkdirSync(outDir, { recursive: true });
  const pngPath = path.join(outDir, `${prefix}.png`);
  const videoPath = path.join(outDir, `${prefix}.mp4`);
  await renderSlide(spec, pngPath, brand);
  renderSlideVideo(pngPath, videoPath, durationMs);
  return { pngPath, videoPath };
}

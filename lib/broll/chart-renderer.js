// chart-renderer.js — Pure SVG chart renderer for B-roll chart slides.
// No canvas dependency; handcrafted SVG for portability.
// Uses sharp (via librsvg) for SVG→PNG conversion.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const W = 1920;
const H = 1080;
const SERIF = 'DejaVu Serif';

const DEFAULT_BRAND = {
  bgColor: '#1A1A1A',
  accentColor: '#C9A961',
  fgColor: '#FFFFFF',
};

function escape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function lighten(hex, amount = 0.08) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lr = Math.round(r + (255 - r) * amount);
  const lg = Math.round(g + (255 - g) * amount);
  const lb = Math.round(b + (255 - b) * amount);
  return `#${lr.toString(16).padStart(2, '0')}${lg.toString(16).padStart(2, '0')}${lb.toString(16).padStart(2, '0')}`;
}

/**
 * Build a pure-SVG bar chart.
 * @param {{ title: string, labels: string[], values: number[], source?: string }} spec
 * @param {object} brand
 * @returns {string} SVG source
 */
export function generateChartSVG(spec, brand = {}) {
  const { bgColor, accentColor, fgColor } = { ...DEFAULT_BRAND, ...brand };
  const { title, labels = [], values = [], source } = spec;
  const lightBg = lighten(bgColor, 0.07);

  // Chart area dimensions
  const chartLeft = 160;
  const chartRight = W - 160;
  const chartTop = 220;
  const chartBottom = H - 200;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  const n = labels.length;
  const maxVal = Math.max(...values, 1);

  // Bar dimensions
  const barPadding = 0.35; // fraction of slot width
  const slotW = chartW / n;
  const barW = slotW * (1 - barPadding);

  // Y-axis grid lines (5 divisions)
  const gridLines = 5;
  const gridSvg = Array.from({ length: gridLines + 1 }, (_, i) => {
    const y = chartTop + (chartH * i) / gridLines;
    const val = Math.round(maxVal * (gridLines - i) / gridLines);
    return `
  <line x1="${chartLeft}" y1="${y}" x2="${chartRight}" y2="${y}"
    stroke="${fgColor}" stroke-width="1" opacity="${i === gridLines ? 0.5 : 0.1}"/>
  <text x="${chartLeft - 16}" y="${y}"
    font-family="${SERIF}, serif" font-size="26"
    fill="${fgColor}" text-anchor="end" dominant-baseline="central"
    opacity="0.65">${val}</text>`;
  }).join('');

  // Bars
  const barsSvg = values.map((val, i) => {
    const barH = (val / maxVal) * chartH;
    const x = chartLeft + i * slotW + (slotW - barW) / 2;
    const y = chartBottom - barH;
    const labelX = x + barW / 2;
    const opacity = 0.85 + (i / Math.max(n - 1, 1)) * 0.15;

    // Value label on top of bar
    const valueLabelY = y - 18;

    return `
  <!-- Bar ${i} -->
  <rect x="${x}" y="${y}" width="${barW}" height="${barH}"
    fill="${accentColor}" opacity="${opacity}" rx="4"/>
  <!-- Value label -->
  <text x="${labelX}" y="${valueLabelY}"
    font-family="${SERIF}, serif" font-size="32" font-weight="bold"
    fill="${accentColor}" text-anchor="middle" dominant-baseline="auto"
    opacity="0.95">${escape(String(val))}</text>
  <!-- X-axis label -->
  <text x="${labelX}" y="${chartBottom + 48}"
    font-family="${SERIF}, serif" font-size="34"
    fill="${fgColor}" text-anchor="middle" dominant-baseline="central"
    opacity="0.85">${escape(labels[i] ?? '')}</text>`;
  }).join('');

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escape(bgColor)}"/>
      <stop offset="100%" stop-color="${escape(lightBg)}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <!-- Title -->
  <rect x="100" y="80" width="8" height="80" fill="${escape(accentColor)}" rx="4"/>
  <text x="136" y="120"
    font-family="${SERIF}, serif" font-size="60" font-weight="bold"
    fill="${escape(accentColor)}" dominant-baseline="central">${escape(title ?? '')}</text>
  <!-- Divider -->
  <line x1="136" y1="178" x2="${chartRight}" y2="178"
    stroke="${escape(accentColor)}" stroke-width="2" opacity="0.4"/>
  <!-- Grid lines and y-axis labels -->
  ${gridSvg}
  <!-- Y-axis -->
  <line x1="${chartLeft}" y1="${chartTop}" x2="${chartLeft}" y2="${chartBottom}"
    stroke="${fgColor}" stroke-width="2" opacity="0.3"/>
  <!-- Bars -->
  ${barsSvg}
  <!-- Source attribution -->
  ${source ? `<text x="${chartRight}" y="${H - 40}"
    font-family="${SERIF}, serif" font-size="24"
    fill="${fgColor}" text-anchor="end" opacity="0.5">${escape(source)}</text>` : ''}
  <!-- Bottom accent bar -->
  <rect x="${W / 2 - 300}" y="${H - 30}" width="600" height="3"
    fill="${escape(accentColor)}" rx="1.5" opacity="0.5"/>
</svg>`;
}

/**
 * Render a chart spec to a PNG file using sharp's SVG support.
 * @param {object} spec - { title, labels, values, source? }
 * @param {string} outPng - Output PNG path
 * @param {object} [brand]
 */
export async function renderChart(spec, outPng, brand) {
  const { default: sharp } = await import('sharp');
  const resolvedBrand = { ...DEFAULT_BRAND, ...(brand ?? spec.brand ?? {}) };
  const svg = generateChartSVG(spec, resolvedBrand);
  const svgBuf = Buffer.from(svg, 'utf8');
  await sharp(svgBuf).png().toFile(outPng);
  return outPng;
}

/**
 * Render a chart spec → PNG → MP4 video clip.
 * @param {object} spec
 * @param {string} outDir
 * @param {string} prefix
 * @param {number} durationMs
 * @param {object} [brand]
 * @returns {Promise<{ pngPath: string, videoPath: string }>}
 */
export async function renderChartClip(spec, outDir, prefix, durationMs = 5000, brand) {
  fs.mkdirSync(outDir, { recursive: true });
  const pngPath = `${outDir}/${prefix}.png`;
  const videoPath = `${outDir}/${prefix}.mp4`;

  await renderChart(spec, pngPath, brand);

  const durSec = Math.max(0.5, durationMs / 1000);
  const fadeOutStart = Math.max(0, durSec - 0.5);
  const vf = `scale=1920:1080,fade=in:0:12,fade=out:st=${fadeOutStart}:d=0.5`;

  execFileSync('ffmpeg', [
    '-y', '-loop', '1', '-i', pngPath,
    '-t', String(durSec),
    '-vf', vf,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-r', '25',
    videoPath,
  ], { stdio: 'pipe' });

  return { pngPath, videoPath };
}

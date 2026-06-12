// Brand auto-extract. Best-effort, never fatal — every step has a fallback.
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { brandDir, brandJsonPath, domainFromUrl, ensureDirs } from './paths.js';

// Block link-local, loopback, and RFC-1918 ranges so brand extraction can't be
// turned into an SSRF probe against the operator's intranet. We also reject any
// scheme that isn't http(s) up-front.
function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  return false;
}

function isPrivateIPv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
  if (lower.startsWith('fe80:')) return true; // link-local
  return false;
}

export async function assertPublicHttpUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error(`Invalid url: ${url}`); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed url scheme: ${parsed.protocol}`);
  }
  const rawHost = parsed.hostname;
  if (!rawHost) throw new Error('URL is missing a hostname');
  // node:url leaves IPv6 hostnames bracketed; strip for IP/DNS checks.
  const host = rawHost.startsWith('[') && rawHost.endsWith(']')
    ? rawHost.slice(1, -1)
    : rawHost;
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error(`Refusing to fetch loopback host: ${host}`);
  }
  // Literal IPs: check directly without DNS so bracketed IPv6 like ::1 is caught.
  const ipFamily = net.isIP(host);
  if (ipFamily === 4 && isPrivateIPv4(host)) {
    throw new Error(`Refusing to fetch private host ${host}`);
  }
  if (ipFamily === 6 && isPrivateIPv6(host)) {
    throw new Error(`Refusing to fetch private host ${host}`);
  }
  if (ipFamily !== 0) return; // public literal IP — no DNS needed
  let addrs;
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    // If DNS fails, let the downstream fetch surface the error instead.
    return;
  }
  for (const a of addrs) {
    if (a.family === 4 && isPrivateIPv4(a.address)) {
      throw new Error(`Refusing to fetch private host ${host} (${a.address})`);
    }
    if (a.family === 6 && isPrivateIPv6(a.address)) {
      throw new Error(`Refusing to fetch private host ${host} (${a.address})`);
    }
  }
}

const DEFAULT_FONT = 'Inter, system-ui, sans-serif';

async function downloadTo(url, filePath) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(filePath, buf);
}

async function fetchLogo(domain, outDir) {
  // Public no-auth fallback that just works. (The logo.dev URL in the spec
  // requires a real token; Google's favicon service is reliably free.)
  const url = `https://www.google.com/s2/favicons?domain=${domain}&sz=256`;
  const outPath = path.join(outDir, 'logo.png');
  try {
    await downloadTo(url, outPath);
    return outPath;
  } catch {
    return null;
  }
}

function rgbToHex(rgb) {
  // Accepts "rgb(10, 20, 30)" / "rgba(...)" / "#abc" / "#aabbcc".
  if (!rgb) return null;
  if (rgb.startsWith('#')) return rgb.length === 4
    ? '#' + [...rgb.slice(1)].map((c) => c + c).join('').toLowerCase()
    : rgb.toLowerCase();
  const m = rgb.match(/\d+(\.\d+)?/g);
  if (!m || m.length < 3) return null;
  const [r, g, b] = m.map(Number);
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
}

async function extractWithPlaywright(url) {
  // Lazy import — playwright might not be installed in CI/dry-run paths.
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const data = await page.evaluate(() => {
      const cs = getComputedStyle(document.body);
      const theme = document.querySelector('meta[name="theme-color"]')?.content || null;
      return {
        bg: cs.backgroundColor,
        fg: cs.color,
        font: cs.fontFamily,
        theme,
      };
    });
    return data;
  } finally {
    await browser.close();
  }
}

export async function extractBrand(url, { refresh = false } = {}) {
  await assertPublicHttpUrl(url);
  ensureDirs();
  const domain = domainFromUrl(url);
  const jsonPath = brandJsonPath(domain);
  if (!refresh && fs.existsSync(jsonPath)) {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  }

  const dir = brandDir(domain);
  fs.mkdirSync(dir, { recursive: true });

  const logoPath = await fetchLogo(domain, dir);

  let computed = null;
  try {
    computed = await extractWithPlaywright(url);
  } catch (e) {
    // Re-throw with a helpful hint when Chromium isn't installed; the CLI
    // catches this and prints the install command.
    if (/Executable doesn't exist|browserType\.launch|Failed to launch/i.test(e.message)) {
      const err = new Error('CHROMIUM_MISSING');
      err.cause = e;
      throw err;
    }
    // Otherwise swallow and use defaults.
  }

  const colors = [];
  if (computed) {
    for (const c of [computed.theme, computed.bg, computed.fg]) {
      const hex = rgbToHex(c);
      if (hex && !colors.includes(hex)) colors.push(hex);
    }
  }
  while (colors.length < 2) colors.push(colors.length === 0 ? '#0a66c2' : '#ffffff');

  const brand = {
    domain,
    logoPath,
    colors: colors.slice(0, 3),
    font: computed?.font || DEFAULT_FONT,
    savedAt: new Date().toISOString(),
  };
  fs.writeFileSync(jsonPath, JSON.stringify(brand, null, 2));
  return brand;
}

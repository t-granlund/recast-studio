/**
 * ass-renderer.js
 * Generate an Advanced SubStation Alpha (.ass) subtitle file with animated
 * word-by-word karaoke-style captions.
 *
 * Supported styles: highlight | popup | underline | wave
 * Supported positions: bottom | center | top
 *
 * ASS color format: &HAABBGGRR  (alpha, blue, green, red — reversed from web hex)
 */

import { writeFileSync } from 'fs';

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------

/**
 * Convert a CSS hex color (#RRGGBB or #RGB) to ASS &H00BBGGRR format.
 * Alpha is always 00 (fully opaque) unless overridden.
 * @param {string} hex   e.g. "#C9A961"
 * @param {string} [alpha="00"]  two hex digits, 00=opaque, FF=invisible
 * @returns {string} e.g. "&H0061A9C9"
 */
export function hexToAss(hex, alpha = '00') {
  const clean = hex.replace('#', '');
  let r, g, b;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  const rr = r.toString(16).padStart(2, '0').toUpperCase();
  const gg = g.toString(16).padStart(2, '0').toUpperCase();
  const bb = b.toString(16).padStart(2, '0').toUpperCase();
  return `&H${alpha}${bb}${gg}${rr}`;
}

// ---------------------------------------------------------------------------
// ASS time format  H:MM:SS.cs  (centiseconds)
// ---------------------------------------------------------------------------

/**
 * Convert milliseconds → ASS timestamp string "H:MM:SS.cs"
 * @param {number} ms
 * @returns {string}
 */
export function msToAssTime(ms) {
  const totalCs = Math.round(ms / 10);
  const cs = totalCs % 100;
  const totalSecs = Math.floor(totalCs / 100);
  const secs = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mins = totalMins % 60;
  const hours = Math.floor(totalMins / 60);
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Position alignment codes
// ---------------------------------------------------------------------------
const POSITION_AN = {
  bottom: 2,   // bottom-center
  center: 5,   // middle-center
  top: 8,      // top-center
};

// ---------------------------------------------------------------------------
// Dialogue event builders per style
// ---------------------------------------------------------------------------

/**
 * Build ASS dialogue lines for "highlight" style.
 * Each word is shown individually with accent color + scale pop when active,
 * then fades back. Words are rendered one per Dialogue line so the active word
 * always stands alone — this gives the clearest TikTok-style beat effect.
 *
 * @param {Array<{text,startMs,endMs}>} words
 * @param {object} colors
 * @param {number} an  alignment code
 * @returns {string[]} array of Dialogue lines
 */
function buildHighlight(words, colors, an) {
  const { fg, accent } = colors;
  const lines = [];

  for (const word of words) {
    const start = msToAssTime(word.startMs);
    const end = msToAssTime(word.endMs);
    // Pop to accent+scale, then settle back to fg
    // \t(t1,t2,...) in centiseconds relative to the event start
    const text =
      `{\\an${an}\\pos(960,${an === 2 ? 980 : an === 8 ? 100 : 540})` +
      `\\1c${fg}\\fscx100\\fscy100` +
      `\\t(0,150,\\fscx115\\fscy115\\1c${accent})` +
      `\\t(150,350,\\fscx100\\fscy100\\1c${fg})` +
      `}${word.text}`;
    lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`);
  }

  return lines;
}

/**
 * Build ASS dialogue lines for "popup" style.
 * Each word appears with a quick fade-in; previous words are NOT repeated
 * (each word is its own timed line). Simple, clean, readable.
 */
function buildPopup(words, colors, an) {
  const { fg } = colors;
  const lines = [];

  for (const word of words) {
    const start = msToAssTime(word.startMs);
    const end = msToAssTime(word.endMs);
    const posY = an === 2 ? 980 : an === 8 ? 100 : 540;
    const text = `{\\an${an}\\pos(960,${posY})\\1c${fg}\\fad(80,0)}${word.text}`;
    lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`);
  }

  return lines;
}

/**
 * Build ASS dialogue lines for "underline" style.
 * All words in the cue are visible; the active word gets accent color and bold
 * underline. Uses two layers: Layer 0 = all words (fg), Layer 1 = active word
 * overlay with accent color + underline.
 *
 * Groups words by their original cue so we can render full sentences.
 */
function buildUnderline(words, colors, an) {
  const { fg, accent } = colors;
  const lines = [];
  const posY = an === 2 ? 980 : an === 8 ? 100 : 540;

  // Group consecutive words that overlap in time into sentence chunks.
  // We keep cue text together by grouping words whose segments are contiguous.
  // Strategy: for each word, render the whole "sentence window" around it.
  // Since we don't carry cue boundaries here, use a simple gap threshold.
  const GAP_THRESHOLD_MS = 500;

  // Build cue groups
  const groups = [];
  let current = [];
  for (let i = 0; i < words.length; i++) {
    if (i === 0) {
      current.push(words[i]);
    } else {
      const gap = words[i].startMs - words[i - 1].endMs;
      if (gap > GAP_THRESHOLD_MS) {
        groups.push(current);
        current = [words[i]];
      } else {
        current.push(words[i]);
      }
    }
  }
  if (current.length) groups.push(current);

  for (const group of groups) {
    for (let wi = 0; wi < group.length; wi++) {
      const activeWord = group[wi];
      const start = msToAssTime(activeWord.startMs);
      const end = msToAssTime(activeWord.endMs);

      // Build sentence: inactive words in fg, active word in accent + underline
      const parts = group.map((w, i) => {
        if (i === wi) {
          return `{\\1c${accent}\\u1}${w.text}{\\u0\\1c${fg}}`;
        }
        return w.text;
      });
      const sentence = parts.join(' ');
      const text = `{\\an${an}\\pos(960,${posY})\\1c${fg}}${sentence}`;
      lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`);
    }
  }

  return lines;
}

/**
 * Build ASS dialogue lines for "wave" style.
 * Each word bounces vertically (small fscy scale + move) as it activates.
 */
function buildWave(words, colors, an) {
  const { fg, accent } = colors;
  const lines = [];
  const baseY = an === 2 ? 980 : an === 8 ? 100 : 540;

  for (const word of words) {
    const start = msToAssTime(word.startMs);
    const end = msToAssTime(word.endMs);
    // Quick upward bounce then settle
    const text =
      `{\\an${an}\\pos(960,${baseY})\\1c${accent}` +
      `\\fscx100\\fscy100` +
      `\\t(0,120,\\fscy115\\fscx108)` +
      `\\t(120,280,\\fscy100\\fscx100)` +
      `\\t(280,400,\\1c${fg})` +
      `}${word.text}`;
    lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`);
  }

  return lines;
}

// ---------------------------------------------------------------------------
// Main renderer
// ---------------------------------------------------------------------------

const DEFAULT_COLORS = {
  fg: hexToAss('#FFFFFF'),
  accent: hexToAss('#C9A961'),
  bg: hexToAss('#1A1A1A'),
};

/**
 * Render an ASS subtitle file from word timing data.
 *
 * @param {object} opts
 * @param {Array<{text,startMs,endMs}>} opts.words      from srtToWords()
 * @param {string}  opts.outputPath   where to write the .ass file
 * @param {'highlight'|'popup'|'underline'|'wave'} [opts.style='highlight']
 * @param {'bottom'|'center'|'top'} [opts.position='bottom']
 * @param {object}  [opts.brand]      optional brand JSON { accentColor, fgColor, bgColor }
 * @param {number}  [opts.playResX=1920]
 * @param {number}  [opts.playResY=1080]
 * @param {string}  [opts.fontName='DejaVu Sans']
 * @param {number}  [opts.fontSize=72]
 */
export function renderAss(opts) {
  const {
    words,
    outputPath,
    style = 'highlight',
    position = 'bottom',
    brand = null,
    playResX = 1920,
    playResY = 1080,
    fontName = 'DejaVu Sans',
    fontSize = 72,
  } = opts;

  // Resolve colors from brand or defaults
  const colors = {
    fg: brand?.fgColor ? hexToAss(brand.fgColor) : DEFAULT_COLORS.fg,
    accent: brand?.accentColor ? hexToAss(brand.accentColor) : DEFAULT_COLORS.accent,
    bg: brand?.bgColor ? hexToAss(brand.bgColor) : DEFAULT_COLORS.bg,
  };

  const an = POSITION_AN[position] ?? 2;
  // Margin from edge in pixels (bottom/top)
  const marginV = position === 'center' ? 0 : 100;

  // Build style line
  // Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour,
  //         OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut,
  //         ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow,
  //         Alignment, MarginL, MarginR, MarginV, Encoding
  const styleLine = [
    'Style: Default',
    fontName,
    fontSize,
    colors.fg,          // PrimaryColour (text)
    colors.accent,      // SecondaryColour (karaoke)
    hexToAss('#000000'), // OutlineColour
    hexToAss('#000000', 'A0'), // BackColour (semi-transparent shadow)
    '-1',               // Bold
    '0',                // Italic
    '0',                // Underline
    '0',                // StrikeOut
    '100',              // ScaleX
    '100',              // ScaleY
    '2',                // Spacing (letter spacing)
    '0',                // Angle
    '1',                // BorderStyle (1=outline+shadow)
    '4',                // Outline
    '1',                // Shadow
    an,                 // Alignment
    '40',               // MarginL
    '40',               // MarginR
    marginV,            // MarginV
    '1',                // Encoding
  ].join(',');

  // Build dialogue events
  let dialogueLines;
  switch (style) {
    case 'popup':
      dialogueLines = buildPopup(words, colors, an);
      break;
    case 'underline':
      dialogueLines = buildUnderline(words, colors, an);
      break;
    case 'wave':
      dialogueLines = buildWave(words, colors, an);
      break;
    case 'highlight':
    default:
      dialogueLines = buildHighlight(words, colors, an);
      break;
  }

  // Assemble the ASS file
  const ass = [
    '[Script Info]',
    `; Animated captions generated by recast-studio (style: ${style})`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    styleLine,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...dialogueLines,
  ].join('\n');

  writeFileSync(outputPath, ass, 'utf8');
  return outputPath;
}

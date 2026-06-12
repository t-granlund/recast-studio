/**
 * words.js
 * Parse an SRT file and distribute each cue's words across the cue's duration,
 * weighting by character length so longer words get proportionally more time.
 *
 * Output: Array of { text, startMs, endMs }
 */

import { readFileSync } from 'fs';

/**
 * Parse an SRT timestamp string "HH:MM:SS,mmm" → milliseconds.
 * @param {string} ts
 * @returns {number}
 */
function srtTimestampToMs(ts) {
  // Handle both comma and period as decimal separator
  const clean = ts.trim().replace(',', '.');
  const [hms, ms] = clean.split('.');
  const [h, m, s] = hms.split(':').map(Number);
  return (h * 3600 + m * 60 + s) * 1000 + (Number(ms) || 0);
}

/**
 * Parse a full SRT string into cue objects.
 * @param {string} srtContent
 * @returns {Array<{ index: number, startMs: number, endMs: number, text: string }>}
 */
export function parseSRT(srtContent) {
  const cues = [];
  // Split on blank lines (two or more newlines)
  const blocks = srtContent.trim().split(/\n\s*\n/);

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 2) continue;

    // First line: sequence number (optional, we skip it)
    let timeLineIdx = 0;
    // Check if first line is a number
    if (/^\d+$/.test(lines[0].trim())) {
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx];
    if (!timeLine) continue;

    const timeMatch = timeLine.match(
      /(\d{1,2}:\d{2}:\d{2}[,\.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,\.]\d{3})/
    );
    if (!timeMatch) continue;

    const startMs = srtTimestampToMs(timeMatch[1]);
    const endMs = srtTimestampToMs(timeMatch[2]);

    // Remaining lines are text
    const text = lines
      .slice(timeLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '') // strip HTML tags (italic, bold)
      .trim();

    if (text) {
      cues.push({ index: cues.length + 1, startMs, endMs, text });
    }
  }

  return cues;
}

/**
 * Split a cue's text into individual word tokens, distributing timing by
 * character-length weight. Punctuation stays attached to the preceding word.
 *
 * @param {{ startMs: number, endMs: number, text: string }} cue
 * @returns {Array<{ text: string, startMs: number, endMs: number }>}
 */
function distributeWords(cue) {
  const rawWords = cue.text.split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  const duration = cue.endMs - cue.startMs;
  // Use character count as weight (minimum 1 to avoid divide-by-zero)
  const charCounts = rawWords.map(w => Math.max(w.replace(/[^a-zA-Z0-9]/g, '').length, 1));
  const totalChars = charCounts.reduce((a, b) => a + b, 0);

  const words = [];
  let cursor = cue.startMs;

  for (let i = 0; i < rawWords.length; i++) {
    const wordDuration = duration * (charCounts[i] / totalChars);
    const wordEnd = cursor + wordDuration;

    words.push({
      text: rawWords[i],
      startMs: Math.round(cursor),
      endMs: Math.round(wordEnd),
    });

    cursor = wordEnd;
  }

  return words;
}

/**
 * Parse an SRT file and return a flat list of per-word timing objects.
 *
 * @param {string} srtPath  Path to the .srt file
 * @returns {Array<{ text: string, startMs: number, endMs: number }>}
 */
export function srtToWords(srtPath) {
  const content = readFileSync(srtPath, 'utf8');
  const cues = parseSRT(content);
  const allWords = [];
  for (const cue of cues) {
    const words = distributeWords(cue);
    allWords.push(...words);
  }
  return allWords;
}

/**
 * Also export per-cue words (useful when you want cue-level grouping).
 *
 * @param {string} srtPath
 * @returns {Array<{ cueIndex: number, startMs: number, endMs: number, words: Array<{text,startMs,endMs}> }>}
 */
export function srtToCueWords(srtPath) {
  const content = readFileSync(srtPath, 'utf8');
  const cues = parseSRT(content);
  return cues.map(cue => ({
    cueIndex: cue.index,
    startMs: cue.startMs,
    endMs: cue.endMs,
    words: distributeWords(cue),
  }));
}

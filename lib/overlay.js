// Post-render brand overlay.
//
// Pipeline (multi-pass, each ffmpeg call is small and easy to debug):
//   1. Build title.mp4   — solid color + drawtext (title + subtitle), N seconds.
//   2. Build outro.mp4   — same style, with deltacrown.com + "Now Franchising".
//   3. Stamp logo top-right onto the input video (if a logo exists).
//   4. Concat [title][stamped][outro] using the concat demuxer (re-encoded to
//      a normalized profile so concat doesn't fail on stream-format mismatches).
//   5. Mux the narration WAV onto the concatenated video. The video is padded
//      to the narration length (or vice-versa) so we don't lose either signal.
//
// Anything optional (logo, narration) degrades gracefully — the function returns
// a playable mp4 even if assets are missing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pickFont, escDrawtext, hexFf } from './ffmpeg-helpers.js';

function probe(videoPath, what) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', what === 'audio' ? 'a:0' : 'v:0',
    '-show_entries',
      what === 'audio'
        ? 'stream=codec_type'
        : 'stream=width,height,duration:format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=0', videoPath,
  ], { encoding: 'utf8' });
  return r.stdout || '';
}

function probeResolution(videoPath) {
  const out = probe(videoPath, 'video');
  const w = Number((out.match(/^width=(\d+)/m) || [])[1]) || 1920;
  const h = Number((out.match(/^height=(\d+)/m) || [])[1]) || 1080;
  return { w, h };
}

function probeDuration(videoPath) {
  const out = probe(videoPath, 'video');
  const m = out.match(/duration=([\d.]+)/);
  return m ? Number(m[1]) : 0;
}

function probeAudioDuration(audioPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audioPath,
  ], { encoding: 'utf8' });
  return r.status === 0 ? Number(r.stdout.trim()) || 0 : 0;
}

function hasAudio(videoPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', videoPath,
  ], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === 'audio';
}

function ff(args, opts = {}) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    stdio: opts.silent ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    throw new Error(`ffmpeg failed (exit ${r.status}). args: ${args.join(' ')}\n${r.stderr || ''}`);
  }
}

function buildCard({ outPath, w, h, durSec, bg, fg, title, subtitle, fontFile, r = 30 }) {
  // Single drawtext per line keeps the filter graph simple.
  const titleEsc = escDrawtext(title);
  const subEsc = subtitle ? escDrawtext(subtitle) : '';
  const fontPart = fontFile ? `fontfile='${fontFile}':` : '';
  const titleFs = Math.round(h / 15); // 72 at 1080p
  const subFs = Math.round(h / 34);   // 32 at 1080p
  const filters = [
    `drawtext=${fontPart}text='${titleEsc}':fontcolor=${hexFf(fg)}:fontsize=${titleFs}:x=(w-text_w)/2:y=(h-text_h)/2-${Math.round(titleFs * 0.6)}`,
  ];
  if (subEsc) {
    filters.push(
      `drawtext=${fontPart}text='${subEsc}':fontcolor=white:fontsize=${subFs}:x=(w-text_w)/2:y=(h-text_h)/2+${Math.round(titleFs * 0.6)}`
    );
  }
  ff([
    '-y',
    '-f', 'lavfi', '-i', `color=c=${hexFf(bg)}:s=${w}x${h}:d=${durSec}:r=${r}`,
    '-vf', filters.join(','),
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
    '-t', String(durSec),
    outPath,
  ]);
}

function stampLogo({ inputVideo, logoPath, outPath, w, h }) {
  // ~10% width, top-right with 24px margin, 80% opacity.
  const filter =
    `[1:v]format=rgba,scale=iw*0.10:-1,colorchannelmixer=aa=0.85[logo];` +
    `[0:v][logo]overlay=W-w-32:32`;
  ff([
    '-y', '-i', inputVideo, '-i', logoPath,
    '-filter_complex', filter,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
    '-c:a', 'copy',
    outPath,
  ]);
}

function normalize({ inputVideo, outPath, w, h, withSilentAudio = false }) {
  // Re-encode to a uniform profile (1920x1080, yuv420p, 30fps, h264) so the
  // concat demuxer doesn't reject mismatched streams. Optionally adds a silent
  // stereo audio track so concat can splice cards (silent) and main (with audio).
  const args = ['-y', '-i', inputVideo];
  if (withSilentAudio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  }
  args.push(
    '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
  );
  if (withSilentAudio) {
    args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  } else {
    args.push('-an');
  }
  args.push(outPath);
  ff(args);
}

function concatDemuxer({ files, outPath }) {
  const listFile = path.join(os.tmpdir(), `recast-concat-${Date.now()}.txt`);
  fs.writeFileSync(listFile, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    ff([
      '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      outPath,
    ]);
  } finally {
    try { fs.unlinkSync(listFile); } catch {}
  }
}

export function applyOverlay({
  inputVideo,
  logoPath,
  brandColor = '#1A1A1A',     // background of cards
  accentColor = '#C9A961',    // title text on cards
  title = 'Recast Studio',
  subtitle = '',
  outroTitle = '',
  outroSubtitle = '',
  outputVideo,
  audioPath = null,           // optional: replace audio track entirely
  titleDur = 1.5,
  outroDur = 1.5,
}) {
  const { w, h } = probeResolution(inputVideo);
  const fontFile = pickFont();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recast-overlay-'));

  // 1) Cards
  const titleMp4 = path.join(tmp, 'title.mp4');
  buildCard({
    outPath: titleMp4, w, h, durSec: titleDur,
    bg: brandColor, fg: accentColor, title, subtitle, fontFile,
  });
  let outroMp4 = null;
  if (outroTitle) {
    outroMp4 = path.join(tmp, 'outro.mp4');
    buildCard({
      outPath: outroMp4, w, h, durSec: outroDur,
      bg: brandColor, fg: accentColor, title: outroTitle, subtitle: outroSubtitle, fontFile,
    });
  }

  // 2) Stamp logo on main video (optional).
  let mainStamped = inputVideo;
  if (logoPath && fs.existsSync(logoPath)) {
    mainStamped = path.join(tmp, 'main-stamped.mp4');
    stampLogo({ inputVideo, logoPath, outPath: mainStamped, w, h });
  }

  // 3) Normalize all parts to identical params (so concat works cleanly).
  const titleNorm = path.join(tmp, 'title-n.mp4');
  const mainNorm = path.join(tmp, 'main-n.mp4');
  normalize({ inputVideo: titleMp4, outPath: titleNorm, w, h, withSilentAudio: true });
  // For main, we want to keep its audio if it has any (will be replaced later
  // if audioPath given). But concat needs a uniform stream layout, so we add
  // silent audio if the main has none.
  const mainHadAudio = hasAudio(mainStamped);
  if (mainHadAudio) {
    // Re-encode video, copy audio re-encoded to AAC/48k stereo.
    ff([
      '-y', '-i', mainStamped,
      '-vf', `scale=${w}:${h},setsar=1,fps=30`,
      '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      mainNorm,
    ]);
  } else {
    normalize({ inputVideo: mainStamped, outPath: mainNorm, w, h, withSilentAudio: true });
  }

  let outroNorm = null;
  if (outroMp4) {
    outroNorm = path.join(tmp, 'outro-n.mp4');
    normalize({ inputVideo: outroMp4, outPath: outroNorm, w, h, withSilentAudio: true });
  }

  // 4a) If we have narration, hold the last frame of the main video so the
  // total runtime accommodates the entire narration before we cut to the outro
  // card. This keeps the closing line on the main visuals, then transitions
  // cleanly to the brand outro card.
  let mainPadded = mainNorm;
  if (audioPath && fs.existsSync(audioPath)) {
    const audioDur = probeAudioDuration(audioPath);
    const mainDur = probeDuration(mainNorm);
    // We want: titleDur + mainPaddedDur >= audioDur (so all narration plays
    // over real visuals, not the outro card). Outro card is bonus tail.
    const targetMainDur = audioDur - titleDur + 0.5; // +0.5s breathing room
    const padSeconds = Math.max(0, targetMainDur - mainDur);
    if (padSeconds > 0.05) {
      mainPadded = path.join(tmp, 'main-padded.mp4');
      ff([
        '-y', '-i', mainNorm,
        '-vf', `tpad=stop_mode=clone:stop_duration=${padSeconds.toFixed(2)}`,
        '-af', `apad=pad_dur=${padSeconds.toFixed(2)}`,
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
        mainPadded,
      ]);
    }
  }

  // 4b) Concat title + (padded) main + outro.
  const concatOut = path.join(tmp, 'concat.mp4');
  const parts = outroNorm ? [titleNorm, mainPadded, outroNorm] : [titleNorm, mainPadded];
  concatDemuxer({ files: parts, outPath: concatOut });

  // 5) Mux narration: delayed by titleDur so it lines up with the start of
  // the main visuals. We pad audio with silence so it covers the outro card.
  if (audioPath && fs.existsSync(audioPath)) {
    const delayMs = Math.round(titleDur * 1000);
    const filterComplex = `[1:a]adelay=${delayMs}|${delayMs},apad[a]`;
    ff([
      '-y',
      '-i', concatOut,
      '-i', audioPath,
      '-filter_complex', filterComplex,
      '-map', '0:v:0', '-map', '[a]',
      '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '192k',
      '-shortest',
      outputVideo,
    ]);
  } else {
    fs.copyFileSync(concatOut, outputVideo);
  }

  // Best-effort cleanup; non-fatal if anything fails.
  try {
    for (const f of fs.readdirSync(tmp)) fs.unlinkSync(path.join(tmp, f));
    fs.rmdirSync(tmp);
  } catch {}
  return outputVideo;
}

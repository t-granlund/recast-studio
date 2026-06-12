#!/usr/bin/env node
// Parse a ```recast``` directive block from $PR_BODY and emit four key=value
// lines to the GitHub Actions $GITHUB_OUTPUT file:
//
//   goal=<text>
//   url=<text>
//   voice=<text>  (default: af_heart)
//   skip=true|false
//
// Reading PR_BODY from the environment (not from a shell-interpolated
// `${{ … }}` value) keeps this injection-safe — a PR opener can not break out
// of the parser into the surrounding workflow shell.
//
// Outputs are written using GitHub's recommended `name<<DELIM\n…\nDELIM`
// heredoc format so multiline values (e.g. a goal that wraps) can't break the
// output file format either.

import fs from 'node:fs';
import crypto from 'node:crypto';

const body = process.env.PR_BODY ?? '';
const outFile = process.env.GITHUB_OUTPUT;

function emit(key, value) {
  if (!outFile) {
    console.log(`${key}=${value}`);
    return;
  }
  const delim = `EOF_${crypto.randomBytes(8).toString('hex')}`;
  fs.appendFileSync(outFile, `${key}<<${delim}\n${value}\n${delim}\n`);
}

const match = body.match(/```recast\s*\n([\s\S]*?)```/);
if (!match) {
  emit('skip', 'true');
  console.error('[recast-directive] no ```recast``` block found in PR body');
  process.exit(0);
}

const config = Object.create(null);
for (const rawLine of match[1].split('\n')) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const idx = line.indexOf(':');
  if (idx === -1) continue;
  const key = line.slice(0, idx).trim();
  const value = line.slice(idx + 1).trim();
  if (key) config[key] = value;
}

const goal = config.goal || '';
const url = config.url || '';
const voice = config.voice || 'af_heart';

if (!goal || !url) {
  emit('skip', 'true');
  console.error('[recast-directive] missing goal or url, skipping run');
  process.exit(0);
}

emit('goal', goal);
emit('url', url);
emit('voice', voice);
emit('skip', 'false');
console.error('[recast-directive] parsed directive ok');

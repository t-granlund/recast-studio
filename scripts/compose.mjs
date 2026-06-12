#!/usr/bin/env node
// compose.mjs — Standalone runner for the Recast Studio multi-clip composer.
//
// Usage:
//   node scripts/compose.mjs --manifest <path> --output <path> [--cwd <dir>]
//
// Options:
//   --manifest <path>   Path to a compose manifest JSON file.  Required.
//   --output   <path>   Destination mp4 path.  Required.
//   --cwd      <dir>    Base directory for resolving relative paths in the
//                       manifest (default: directory of the manifest file).
//   --validate-only     Validate the manifest then exit without rendering.
//   --help              Show this help message.
//
// The runner:
//   1. Loads and JSON-parses the manifest.
//   2. Validates it against the JSON schema (manifest-schema.json) using a
//      bundled tiny structural validator — no runtime npm dependencies needed.
//   3. Calls compose() from lib/compose/compose.js.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, compose } from '../lib/compose/compose.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Arg parsing (no commander dependency so this script stays zero-dep)
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { manifest: null, output: null, cwd: null, validateOnly: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--validate-only') {
      args.validateOnly = true;
    } else if ((a === '--manifest' || a === '-m') && argv[i + 1]) {
      args.manifest = argv[++i];
    } else if ((a === '--output' || a === '-o') && argv[i + 1]) {
      args.output = argv[++i];
    } else if (a === '--cwd' && argv[i + 1]) {
      args.cwd = argv[++i];
    }
  }
  return args;
}

function printUsage() {
  console.log(`
Recast Studio — Multi-Clip Composer
────────────────────────────────────
Usage:
  node scripts/compose.mjs --manifest <path> --output <path> [options]

Options:
  --manifest  <path>   Compose manifest JSON file  (required)
  --output    <path>   Destination mp4 file         (required unless --validate-only)
  --cwd       <dir>    Base dir for path resolution  (default: manifest directory)
  --validate-only      Validate manifest and exit without rendering
  --help               Show this message

Example:
  node scripts/compose.mjs \\
    --manifest examples/compose-example.json \\
    --output output/composite.mp4
`.trim());
}

// ---------------------------------------------------------------------------
// Schema validation (structural, no ajv required)
// ---------------------------------------------------------------------------

function validateAgainstSchema(manifest) {
  // Use the bundled JS validator from compose.js (which already implements
  // all schema constraints).  This gives full coverage without a JSON-Schema
  // library at runtime.
  validateManifest(manifest);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printUsage();
    process.exit(0);
  }

  if (!args.manifest) {
    console.error('Error: --manifest is required.');
    printUsage();
    process.exit(1);
  }

  // Resolve manifest path.
  const manifestPath = path.resolve(process.cwd(), args.manifest);
  if (!fs.existsSync(manifestPath)) {
    console.error(`Error: manifest file not found: ${manifestPath}`);
    process.exit(1);
  }

  // Parse manifest.
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    console.error(`Error: failed to parse manifest JSON: ${err.message}`);
    process.exit(1);
  }

  // Validate.
  try {
    validateAgainstSchema(manifest);
  } catch (err) {
    console.error(`Manifest validation error: ${err.message}`);
    process.exit(2);
  }

  if (args.validateOnly) {
    console.log('Manifest is valid.');
    process.exit(0);
  }

  if (!args.output) {
    console.error('Error: --output is required (or use --validate-only).');
    printUsage();
    process.exit(1);
  }

  const outputVideo = path.resolve(process.cwd(), args.output);
  const cwd = args.cwd
    ? path.resolve(process.cwd(), args.cwd)
    : path.dirname(manifestPath);

  // Run composer.
  try {
    await compose({
      manifest,
      outputVideo,
      cwd,
      log: (...a) => console.log(...a),
    });
    console.log(`\nCompose complete: ${outputVideo}`);
  } catch (err) {
    console.error(`\nCompose failed: ${err.message}`);
    if (process.env.DEBUG) console.error(err.stack);
    process.exit(3);
  }
}

main();

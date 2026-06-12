#!/usr/bin/env node
// mcp/standalone.js — Entry point for running the Recast Studio MCP server.
// Usage: node mcp/standalone.js
// This file intentionally avoids modifying bin/recast.js so it stays safe
// for concurrent development on that file.
import { startServer } from './server.js';

startServer().catch((err) => {
  process.stderr.write(`[recast-mcp] fatal: ${err?.stack || err}\n`);
  process.exit(1);
});

// mcp/server.js — Recast Studio MCP stdio server.
// Uses @modelcontextprotocol/sdk to expose recast tools to Claude Code, Cursor, etc.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { TOOL_DEFINITIONS, handleTool } from './tools.js';

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const server = new Server(
  { name: 'recast-studio', version: '0.1.0' },
  { capabilities: { tools: {} } },
);

// List tools
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOL_DEFINITIONS,
}));

// Call tool
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  return handleTool(name, args ?? {});
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

export async function startServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // MCP servers communicate only over stdio; no console output after connect.
}

# Recast Studio — MCP Server

Exposes Recast Studio as an [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server so Claude Code, Cursor, Code Puppy, and any other MCP-aware AI tool can call it directly.

## Prerequisites

1. Node.js ≥ 20
2. In the repo root: `npm install`

## Tools exposed

| Tool | What it does |
|---|---|
| `recast_train` | Full pipeline: plan → auto-drive → brand → script → TTS → render → MP4 |
| `recast_render` | Manually render a Playwright trace + audio into MP4 |
| `recast_brand` | Extract a brand pack (colors, fonts, logo) for any public URL |
| `recast_list_videos` | List all MP4s in `./output/` and `~/.recast-studio/library/` with metadata |
| `recast_voices` | List available Kokoro TTS voices |

---

## Setup

### Claude Code

```bash
claude mcp add recast-studio -- node /full/path/to/recast-studio/mcp/standalone.js
```

Replace `/full/path/to/recast-studio` with the absolute path to this repo.  
Verify with: `claude mcp list`

### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "recast-studio": {
      "command": "node",
      "args": ["/full/path/to/recast-studio/mcp/standalone.js"]
    }
  }
}
```

Restart Cursor after saving the file.

### Windsurf / Cascade (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "recast-studio": {
      "command": "node",
      "args": ["/full/path/to/recast-studio/mcp/standalone.js"]
    }
  }
}
```

### Codex / Code Puppy (OpenAI agents)

Code Puppy follows the standard MCP `stdio` convention. Add to your agent config:

```json
{
  "tools": [
    {
      "type": "mcp",
      "server": {
        "command": "node",
        "args": ["/full/path/to/recast-studio/mcp/standalone.js"]
      }
    }
  ]
}
```

### Generic MCP client

Any client that supports stdio MCP servers can connect with:

```
command: node
args:    ["/full/path/to/recast-studio/mcp/standalone.js"]
```

---

## Example prompts (Claude Code)

Once the server is connected, try these prompts in Claude Code:

1. **Make a training video:**
   > "Use recast to make a 60-second training video about how to use this repo. Point it at the deployed app at https://myapp.vercel.app"

2. **List existing videos:**
   > "List all the brand videos I've made"

3. **Extract a brand pack:**
   > "Extract the brand pack for stripe.com"

---

## Running manually (for testing)

```bash
# Should start and exit cleanly when stdin closes:
node mcp/standalone.js < /dev/null

# Test the initialize handshake:
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}' \
  | node mcp/standalone.js | head -20

# List all tools:
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' \
  | node mcp/standalone.js
```

---

## File structure

```
mcp/
├── standalone.js   ← entry point (run this)
├── server.js       ← MCP server wiring (@modelcontextprotocol/sdk)
├── tools.js        ← tool definitions + handlers
└── README.md       ← this file
```

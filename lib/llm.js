// LLM provider routing. One entry point: chat({ system, user, json }).
// Detection order: Synthetic API key -> Claude Code CLI -> codex CLI -> OpenAI key.
// The `--llm` CLI flag sets the RECAST_LLM env var which short-circuits detection.
import { execFileSync } from 'node:child_process';

function has(bin) {
  // `command` is a shell builtin, so we look up the binary via execFileSync
  // against `sh -c` with the binary name passed as an argv element (not
  // interpolated into the command string) to keep this injection-safe.
  try {
    execFileSync('sh', ['-c', 'command -v "$1"', '_', bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function detectProvider() {
  const forced = process.env.RECAST_LLM;
  if (forced) return forced;
  if (process.env.SYNTHETIC_API_KEY) return 'synthetic';
  if (has('claude')) return 'claude';
  if (has('codex')) return 'codex';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return null;
}

async function chatOpenAICompatible({ baseURL, apiKey, model, system, user, json }) {
  // Lazy import so the CLI can boot without the SDK present for non-LLM commands.
  const { default: OpenAI } = await import('openai');
  const client = new OpenAI({ apiKey, baseURL });
  const resp = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: json ? { type: 'json_object' } : undefined,
    temperature: 0.2,
  });
  return resp.choices[0]?.message?.content ?? '';
}

function chatCli(bin, args, prompt) {
  // Both `claude -p` and `codex exec` accept a single prompt arg and print to stdout.
  // We use execFileSync to avoid shell-escaping the prompt.
  const out = execFileSync(bin, [...args, prompt], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return out;
}

export async function chat({ system, user, json = false }) {
  const provider = detectProvider();
  const merged = `${system}\n\n${user}${json ? '\n\nReturn ONLY valid JSON.' : ''}`;

  if (provider === 'synthetic') {
    return chatOpenAICompatible({
      baseURL: 'https://api.synthetic.new/openai/v1',
      apiKey: process.env.SYNTHETIC_API_KEY,
      model: 'hf:Qwen/Qwen3-235B-A22B-Instruct-2507',
      system,
      user,
      json,
    });
  }
  if (provider === 'claude') {
    // Claude Code CLI non-interactive mode. --output-format json wraps the
    // model output in a "result" field; unwrap so plan/script parsers receive
    // the inner text directly.
    const wrapped = chatCli('claude', ['-p', '--output-format', 'json'], merged);
    try {
      const obj = JSON.parse(wrapped);
      if (typeof obj.result === 'string') return obj.result;
    } catch { /* not JSON — fall through */ }
    return wrapped;
  }
  if (provider === 'codex') {
    return chatCli('codex', ['exec'], merged);
  }
  if (provider === 'openai') {
    return chatOpenAICompatible({
      baseURL: 'https://api.openai.com/v1',
      apiKey: process.env.OPENAI_API_KEY,
      model: 'gpt-4o-mini',
      system,
      user,
      json,
    });
  }

  throw new Error(
    'No LLM provider available. Set one of:\n' +
      '  - SYNTHETIC_API_KEY (recommended)\n' +
      '  - install Claude Code CLI (`claude`)\n' +
      '  - install codex CLI\n' +
      '  - OPENAI_API_KEY\n' +
      'Or pass --llm to force a provider.'
  );
}

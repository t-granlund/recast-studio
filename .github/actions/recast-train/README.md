# `recast-train` — Composite Action

A reusable GitHub Actions composite action that generates a narrated training/demo video from a goal description and a URL, using [Recast Studio](https://github.com/t-granlund/recast-studio).

---

## Usage

```yaml
- uses: YOUR_ORG/recast-studio/.github/actions/recast-train@main
  with:
    goal: 'Show me the new checkout flow'
    url:  'https://staging.myapp.com'
    voice: 'af_heart'          # optional
    output: 'output/demo.mp4'  # optional
```

---

## Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `goal` | ✅ | — | Plain-language description of what to demonstrate |
| `url` | ✅ | — | Target URL (staging / preview environment) |
| `voice` | No | `af_heart` | Voice ID used for narration |
| `output` | No | `recast-output.mp4` | Output file path for the generated `.mp4` |

---

## Outputs

| Output | Description |
|--------|-------------|
| `video-path` | Absolute path to the generated video file |

---

## Requirements

- Runs on **ubuntu-latest** (uses `apt-get` to install `ffmpeg`)
- Node 20 (set up automatically by the action)
- Chromium installed via Playwright (handled automatically)

---

## Full Example Workflow

```yaml
name: Demo Video

on:
  pull_request:
    types: [opened, synchronize]

permissions:
  pull-requests: write

jobs:
  demo:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Generate demo video
        id: recast
        uses: YOUR_ORG/recast-studio/.github/actions/recast-train@main
        with:
          goal: 'Walk through the sign-up flow'
          url:  'https://staging.myapp.com/signup'
          output: 'output/pr-demo.mp4'
        env:
          SYNTHETIC_API_KEY: ${{ secrets.SYNTHETIC_API_KEY }}
          OPENAI_API_KEY:    ${{ secrets.OPENAI_API_KEY }}

      - name: Upload artifact
        uses: actions/upload-artifact@v4
        with:
          name: pr-demo-video
          path: ${{ steps.recast.outputs.video-path }}
          retention-days: 14

      - name: Comment on PR
        uses: actions/github-script@v7
        with:
          script: |
            await github.rest.issues.createComment({
              owner: context.repo.owner,
              repo:  context.repo.repo,
              issue_number: context.payload.pull_request.number,
              body: '🎬 Demo video generated! Download from the [workflow artifacts](https://github.com/' +
                    context.repo.owner + '/' + context.repo.repo + '/actions/runs/' + context.runId + ').',
            });
```

---

## Secrets

| Secret | Required? | Purpose |
|--------|-----------|---------|
| `SYNTHETIC_API_KEY` | Optional | LLM routing for narration |
| `OPENAI_API_KEY` | Optional | OpenAI narration backend |

The `GITHUB_TOKEN` provided automatically by GitHub Actions is sufficient for posting comments and uploading release assets.

---

## How It Works

1. Sets up Node 20
2. Installs `ffmpeg` via `apt-get`
3. Attempts `npm install -g recast-studio`; if unavailable, clones the repo from GitHub
4. Installs Playwright Chromium
5. Runs `recast.js train --goal … --url … --output …`
6. Returns the absolute path to the generated `.mp4` via the `video-path` output

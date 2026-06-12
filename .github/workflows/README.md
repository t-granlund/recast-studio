# Recast Studio — GitHub Actions

Automatically generate narrated training/demo videos for pull requests and releases using [Recast Studio](https://github.com/t-granlund/recast-studio).

---

## Workflows

| File | Trigger | What it does |
|------|---------|-------------|
| `test.yml` | Push to `main`, every PR | Installs deps and runs `npm test` (the `node --test` suite) plus a CLI boot smoke. Fast (~60s) gate against regressions. |
| `recast-on-pr.yml` | PR opened / synchronized | Reads a `recast` block from the PR body, generates a demo video, uploads it as a workflow artifact, and posts a comment with a download link + preview frame |
| `recast-on-tag.yml` | Git tag matching `v*.*.*` | Reads `.recast/release.manifest.json`, generates a release video, and attaches it to the GitHub Release |

---

## Required Secrets

Configure these in **Settings → Secrets and variables → Actions**:

| Secret | Required? | Purpose |
|--------|-----------|---------|
| `GITHUB_TOKEN` | ✅ Auto-provided | Post PR comments, attach release assets |
| `SYNTHETIC_API_KEY` | Optional | LLM routing for Recast narration (fallback works without it) |
| `OPENAI_API_KEY` | Optional | OpenAI voice/narration backend |

No additional secrets are needed for basic operation — `GITHUB_TOKEN` is sufficient for PR comments and release uploads.

---

## PR Body Directive Format

To trigger a demo video on a pull request, include a fenced `recast` block in the PR description:

````markdown
```recast
goal: Show me the new checkout flow
url: https://staging.myapp.com
voice: af_heart
```
````

### Fields

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `goal` | ✅ | — | Plain-language description of what to demonstrate |
| `url` | ✅ | — | The URL of the deployed preview / staging environment |
| `voice` | No | `af_heart` | Voice ID for narration |

### Behaviour when no block is present

If the PR body contains no `recast` block, the workflow exits cleanly with the message:
> No recast directive found in PR body — skipping.

No video is generated, no comment is posted.

---

## Try It

Open a pull request and include this in the body:

````markdown
```recast
goal: Walk me through the sign-up flow
url: https://staging.myapp.com/signup
voice: af_heart
```
````

The workflow will:
1. Parse the directive
2. Launch Chromium + Recast Studio
3. Generate `pr-demo.mp4`
4. Upload it as a workflow artifact (retained 14 days)
5. Post a PR comment with a download link, preview image, and duration/size stats

---

## Release Manifest

For tag-triggered release videos, create `.recast/release.manifest.json` in your repo:

```json
{
  "goal": "Show the new features in this release",
  "url": "https://staging.myapp.com",
  "voice": "af_heart"
}
```

When a tag matching `v*.*.*` is pushed, the workflow generates a video and attaches it to the GitHub Release.

---

## Reusing the Composite Action in Other Repos

The `.github/actions/recast-train/` directory contains a composite action you can reference from any repository on the same GitHub instance.

### Usage

```yaml
- uses: YOUR_ORG/recast-studio/.github/actions/recast-train@main
  with:
    goal: 'Show me the checkout flow'
    url:  'https://staging.myapp.com'
    voice: 'af_heart'         # optional, default: af_heart
    output: 'demo.mp4'        # optional, default: recast-output.mp4
```

### Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `goal` | ✅ | — | Goal / scenario description |
| `url` | ✅ | — | Target URL |
| `voice` | No | `af_heart` | Narration voice ID |
| `output` | No | `recast-output.mp4` | Output file path |

### Full example workflow using the composite action

```yaml
name: Demo video on PR

on:
  pull_request:
    types: [opened, synchronize]

jobs:
  demo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: YOUR_ORG/recast-studio/.github/actions/recast-train@main
        with:
          goal: 'Show the new feature'
          url:  'https://staging.myapp.com'
          output: 'output/demo.mp4'
      - uses: actions/upload-artifact@v4
        with:
          name: demo-video
          path: output/demo.mp4
```

---

## Architecture

```
.github/
├── workflows/
│   ├── recast-on-pr.yml     ← PR demo video workflow
│   ├── recast-on-tag.yml    ← Release video workflow
│   └── README.md            ← This file
└── actions/
    └── recast-train/
        ├── action.yml       ← Composite action
        └── README.md        ← Action-specific docs
```

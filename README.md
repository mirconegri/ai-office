# ai-office

A self-hosted **virtual office** where a small team of AI agents "lives" in a
simulated physical space: each agent sits at a desk, strictly respects its
role, collaborates by passing turns to colleagues, and produces a shared
Markdown deliverable. You are the boss: assign work, steer it mid-flight,
hire or fire agents, and stop everything instantly.

Built to run on a phone. **Zero dependencies** — Node.js built-in modules
only (`node:http`, `node:fs/promises`, `node:crypto`, native `fetch`), no
build step, no Docker. It starts instantly with `node server.js` and was
designed for an Android ARM64 device running [Homedroid](https://homedroid.app)
(Alpine Linux via `proot`), exposed through a Cloudflare Tunnel.

![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Dependencies](https://img.shields.io/badge/dependencies-0-blue)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

---

## How it works

```
                        ┌─────────────────────────────────────────────┐
                        │                 Browser (you)               │
                        │  ┌──────────┐ ┌──────────┐ ┌─────────────┐  │
                        │  │  Office  │ │ Internal │ │ Deliverable │  │
                        │  │ floor    │ │  chat    │ │  (Markdown) │  │
                        │  │  plan    │ │  feed    │ │             │  │
                        │  └────┬─────┘ └────┬─────┘ └──────┬──────┘  │
                        └───────┼────────────┼──────────────┼─────────┘
                                │  polling every 2s (session cookie)
                                ▼            ▼              ▼
                        ┌─────────────────────────────────────────────┐
                        │          ai-office server (Node.js)         │
                        │                                             │
                        │  ┌────────────┐   ┌──────────────────────┐  │
                        │  │ REST API   │   │ Orchestrator         │  │
                        │  │ /api/*     │──▶│ turn loop, MAX_TURNS │  │
                        │  └────────────┘   │ AbortController stop │  │
                        │  ┌────────────┐   └──────────┬───────────┘  │
                        │  │ state.json │              │ JSON mode    │
                        │  │ (DATA_DIR) │              ▼              │
                        │  └────────────┘   ┌──────────────────────┐  │
                        └───────────────────│ AI provider API      │──┘
                                            │ DeepSeek/OpenRouter  │
                                            └──────────────────────┘
```

1. You assign a task from the web UI.
2. **Nexus** (Orchestrator & Office Manager) breaks it down and delegates.
3. **Vector** (Analyst & Strategist) structures the analysis in the shared document.
4. **Kernel** (Developer & Creator) builds the concrete work on top of it.
5. **Sentinel** (QA & Critic) reviews, fixes, and polishes.
6. Nexus verifies the result and declares `DONE`.

Every turn, the active agent returns a strict JSON object containing its
desk status, a chat message to colleagues, the **complete updated shared
document**, and the id of the next agent. The desk of the working agent
lights up in the floor plan in real time.

### Design decisions

- **Strict roles, spatial awareness.** Each agent's system prompt states its
  desk, its competence boundaries, and the full colleague roster. If work
  falls outside its role, it must ask the competent colleague and hand over
  the turn instead of improvising.
- **Cumulative deliverable.** Agents always return the full document,
  integrating previous work instead of overwriting it. Only the Office
  Manager may close a job: a `DONE` from anyone else is routed to the
  manager for final verification.
- **Context-cache friendly prompts.** The static part of the system prompt
  (office rules, agent identity, roster, output schema) comes first; the
  dynamic part (current task, document, recent chat) is appended last, so
  provider context caching can reuse the prefix across turns.
- **Anti-loop guardrails.** `MAX_TURNS` caps consecutive turns per run, a
  1.2s pause separates turns, an `AbortController` powers the instant Stop
  button, and malformed JSON triggers one corrective retry before failing
  cleanly with a visible error.
- **Boring persistence.** All state (agents, chat, deliverable, job) lives
  in a single `state.json` under `DATA_DIR`, written atomically
  (temp file + rename) through a serialized write queue.
- **Real tools, guarded.** Agents can search and fetch the public web,
  create real files in a workspace folder, and — only if the boss enables
  it — run allowlisted terminal commands inside that workspace. Every
  tool call is posted to the office chat. See [Agent tools](#agent-tools).

## Agent tools

Agents do more than write text. In their JSON reply they may include a
`tool_calls` array; the office executes the calls, feeds the results
back, and the same agent finishes its turn informed (up to 3 tool rounds
per turn). Tool toggles live in **Settings → Agent tools**.

| Tool | What it does | Guardrails |
|------|--------------|------------|
| `web_search` | Search the public web (titles, URLs, snippets) | Keyless DuckDuckGo HTML endpoint |
| `web_fetch` | Fetch a page, return readable text | SSRF guard: private/loopback/link-local ranges blocked, every redirect re-validated, 15s timeout, size caps |
| `list_files` / `read_file` / `write_file` | Real files in `DATA_DIR/workspace` | Paths confined to the workspace (`../` escapes rejected), size caps; files are listed and downloadable in the UI |
| `run_command` | Terminal inside the workspace | **Off by default.** No shell (argv only, pipes/redirects rejected), binary allowlist (`ls`, `cat`, `grep`, `node`, `python3`, `ffmpeg`, `ffprobe`, …), `rm -rf` refused, paths confined, 20s timeout (10 minutes for `ffmpeg` renders), environment stripped of all tokens and API keys. Non-zero exits are reported as failures with their output, so agents can fix their commands |

Web content is treated as untrusted data in the prompt: agents are told
to ignore instructions embedded in fetched pages. Terminal access runs
real commands on the host device, so enable it only with models you
trust — `node`/`python3` can execute workspace scripts by design.

With `ffmpeg` installed on the host (on Homedroid/Alpine:
`apk add ffmpeg font-dejavu fontconfig`), agents can also render real
media — for example a vertical text video: write scene text files and a
filter graph to the workspace, encode with
`ffmpeg -filter_complex_script filter.txt`, and verify the result with
`ffprobe`. The rendered file appears in the workspace list for download.

## TikTok publishing (official API)

Agents can publish workspace videos to TikTok through the official
Content Posting API — never with account passwords. The flow is:

1. Create a TikTok developer app at
   [developers.tiktok.com](https://developers.tiktok.com), add the
   **Login Kit** and **Content Posting API** products, and request the
   scopes `user.info.basic`, `video.publish`, `video.upload`.
2. Register the redirect URI `https://<your-office-host>/oauth/tiktok/callback`
   (for the reference deployment:
   `https://agents.mirconegri.com/oauth/tiktok/callback`).
3. In the office **Settings → TikTok publishing**, enter the client key,
   client secret and redirect URI, save, then **Connect TikTok account**
   and approve the OAuth consent in the TikTok tab.
4. Agents now get a `publish_tiktok` tool. It only *requests* a
   publication: the request appears in the office UI, and the server
   uploads the file (chunked FILE_UPLOAD) only after you click
   **Approve & publish**. OAuth tokens live in `settings.json` (mode
   0600) and are never exposed to agents or the browser.

TikTok policy note: apps that have not passed TikTok's audit can only
post privately (`SELF_ONLY`); public posting unlocks after the audit.
Submit the audit from the developer portal once the integration works
end to end in private mode.

## The default team

| Agent | Role | Desk | Job |
|-------|------|------|-----|
| Nexus | Orchestrator & Office Manager | Central Node | Receives assignments, delegates, verifies, closes |
| Vector | Analyst & Strategist | Analysis Bay | Requirements, architecture, risks, structure |
| Kernel | Developer & Creator | Build Bay | Code, specs, finished operational content |
| Sentinel | QA & Critic | Review Bay | Bug hunting, gaps, inconsistencies, polish |

Click any desk in the UI to edit name, role, desk, color, or
instructions — or let the agent go. **Hire agent** adds a new one with
its own desk and persona.

## Quick start (local)

```bash
git clone <this-repo> ai-office
cd ai-office
cp .env.example .env        # fill in ADMIN_TOKEN (the AI key can also be added later in Settings)
node server.js
```

Open <http://localhost:3010> and log in with your `ADMIN_TOKEN` on the
login screen. The server exchanges it for an HttpOnly session cookie
(7 days by default), so the token itself is never stored in the browser
or put in a URL. Use the **Esci** (logout) button to end the session.

Generate a token with:

```bash
openssl rand -hex 32
```

## Configuration

Two layers, in order of precedence:

1. **In-app Settings** (top-right of the UI): provider, model, API key,
   thinking mode, reasoning effort, temperature, max turns and turn
   pause. Saved to `DATA_DIR/settings.json` (mode `0600`) and applied
   immediately, no restart needed. The API key is stored server-side and
   never sent back to the browser (only a masked hint is shown).
2. **Environment variables**: the boot defaults used until Settings
   override them. A `.env` file next to `server.js` (or in the working
   directory, or in `DATA_DIR`) is loaded automatically; real environment
   variables win over `.env` values.

### Providers

Any OpenAI-compatible chat API can power the office:

| Provider | Base URL | Default model |
|----------|----------|---------------|
| DeepSeek | `https://api.deepseek.com` | `deepseek-flash` |
| OpenRouter | `https://openrouter.ai/api/v1` | `deepseek/deepseek-v4.1-flash` |
| Custom | *(your endpoint)* | *(your model id)* |

The Settings menu includes a **Test connection** button that checks the
provider's `/models` endpoint and verifies the chosen model id. Endpoints
that reject `response_format: json_object` are retried once without it;
the JSON contract is still enforced by parsing.

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3010` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `AI_PROVIDER` | `deepseek` | `deepseek`, `openrouter`, or `custom` |
| `AI_API_KEY` | — | API key for the chosen provider (falls back to `DEEPSEEK_API_KEY` / `OPENROUTER_API_KEY`) |
| `AI_MODEL` | provider default | Model id sent to the API (falls back to `DEEPSEEK_MODEL`) |
| `AI_BASE_URL` | provider default | Endpoint root; `/chat/completions` is appended (falls back to `DEEPSEEK_API_URL`) |
| `AI_THINKING` | *(API default: enabled)* | `disabled` for faster/cheaper turns |
| `AI_REASONING_EFFORT` | *(API default: high)* | `low`, `high`, or `max` |
| `AI_TEMPERATURE` | `0.6` | Sampling temperature, 0–2 |
| `ADMIN_TOKEN` | — | Login token; also accepted as `x-admin-token` header (required) |
| `SESSION_TTL_HOURS` | `168` | Browser session lifetime in hours (7 days) |
| `COOKIE_SECURE` | auto | `1` forces the `Secure` cookie flag, `0` disables it; auto-detects HTTPS via `x-forwarded-proto` |
| `MAX_TURNS` | `8` | Max consecutive agent turns per run |
| `TURN_PAUSE_MS` | `1200` | Pause between turns, in milliseconds |
| `TOOLS_WEB` | `1` | Enable `web_search` / `web_fetch` |
| `TOOLS_FILES` | `1` | Enable workspace file tools |
| `TOOLS_TERMINAL` | `0` | Enable the sandboxed `run_command` terminal tool |
| `TIKTOK_CLIENT_KEY` | _(empty)_ | TikTok developer app client key |
| `TIKTOK_CLIENT_SECRET` | _(empty)_ | TikTok developer app client secret |
| `TIKTOK_REDIRECT_URI` | _(empty)_ | OAuth redirect URI registered in the TikTok app |
| `AI_TIMEOUT_MS` | `240000` | Per-call AI timeout; transient timeouts/5xx retry twice with backoff |
| `DATA_DIR` | `./data` | Directory holding `state.json` and `settings.json` |

The legacy `DEEPSEEK_*` variables keep working as fallbacks. Without
`ADMIN_TOKEN` the API fails closed (`503`); without an AI API key the UI
loads and points at Settings, but agents cannot start working.

> **Which model id?** `deepseek-flash` *is* DeepSeek V4.1 Flash. Per the
> official [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing)
> page, that id is currently served by **DeepSeek-V4.1-Flash-1214** with
> JSON output support and a 1M context window. `DeepSeek-V4.1-Flash` is
> only the display name — never send it as the model. The other current
> id is `deepseek-v4-pro`. Thinking mode is on by default (effort
> `high`); the office reads only the final `content`, so reasoning never
> leaks into the deliverable.

## API

Browser access uses a login session: `POST /api/login` with the admin
token sets an HttpOnly, `SameSite=Strict` cookie. Scripts can instead send
the `x-admin-token` header. Query-string tokens are deliberately rejected
(they leak into logs and history). `/health` is public.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/health` | Liveness check: `{ ok, service, time, running }` |
| `GET` | `/api/session` | `{ authenticated: boolean }` for the UI boot check |
| `POST` | `/api/login` | Log in `{ token }` → sets the session cookie (rate-limited) |
| `POST` | `/api/logout` | End the session and clear the cookie |
| `GET` | `/api/state` | Full office state: agents, chat, deliverable, job, config |
| `GET` | `/api/settings` | Current settings (API key masked, never returned raw) |
| `PUT` | `/api/settings` | Save provider/model/key/generation/office settings |
| `POST` | `/api/settings/test` | Test a provider configuration against its `/models` endpoint |
| `GET` | `/api/files` | List workspace files produced by agents |
| `GET` | `/api/files/:name` | Download a workspace file |
| `GET` | `/api/tiktok/connect` | Start the TikTok OAuth flow (returns the authorize URL) |
| `POST` | `/api/tiktok/disconnect` | Remove TikTok tokens from the server |
| `GET` | `/oauth/tiktok/callback` | TikTok OAuth redirect target (state-validated) |
| `GET` | `/api/publish` | List TikTok publish requests |
| `POST` | `/api/publish/:id/approve` | Approve a request: server uploads via the official API |
| `POST` | `/api/publish/:id/reject` | Reject a publish request |
| `POST` | `/api/jobs` | Assign a task `{ task, resetDocument?, startAgentId? }` → `202` |
| `POST` | `/api/jobs/stop` | Stop the running cycle immediately |
| `POST` | `/api/jobs/nudge` | Boss directive `{ message }`: read next turn, or resumes work if idle |
| `POST` | `/api/agents` | Hire an agent `{ name, role, desk, avatar?, color?, persona }` |
| `PUT` | `/api/agents/:id` | Update an agent's fields |
| `DELETE` | `/api/agents/:id` | Fire an agent |
| `POST` | `/api/reset` | Clear chat/document/job (`{ resetAgents: true }` also restores the default team) |

Example:

```bash
curl -X POST http://localhost:3010/api/jobs \
  -H "x-admin-token: $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"task":"Write a launch plan for a coffee subscription startup","resetDocument":true}'
```

### Agent output contract

Each AI call uses `response_format: { "type": "json_object" }` (with a
one-time fallback for endpoints that reject it) and must return:

```json
{
  "desk_status": "Sketching the rollout plan",
  "chat_message": "Structure is ready, Kernel — over to you for the details.",
  "deliverable_title": "Coffee subscription launch plan",
  "deliverable_content": "# Coffee subscription launch plan\n\n...",
  "next_agent_id": "kernel",
  "tool_calls": [{ "tool": "web_search", "args": { "query": "coffee subscription churn benchmarks" } }]
}
```

`next_agent_id` is either an exact colleague id or `"DONE"`.
`tool_calls` is optional: when present, the office runs the calls and
returns the results to the same agent, which then finishes its turn.

## Deploy on Homedroid + Cloudflare Tunnel

This is the reference deployment: an Android phone running Homedroid,
with the office reachable at `https://agents.mirconegri.com`.

### 1. Create the deployment

1. In Homedroid, create a new **Deployment** from this repository (or upload
   the project archive).
2. Start command: `node server.js` — no install or build step is needed.
3. Set the environment variables from the table above, at minimum
   `DEEPSEEK_API_KEY` and a long random `ADMIN_TOKEN`.
4. Point `DATA_DIR` at a persistent folder outside the deployment directory
   if your setup allows it, so redeploys keep the office state. Otherwise,
   back up `data/state.json` before redeploying.
5. Start the deployment and confirm the log shows
   `ai-office listening on http://0.0.0.0:3010`.

### 2. Expose it with Cloudflare Tunnel

1. In Cloudflare Zero Trust → **Networks → Tunnels**, open the tunnel that
   runs on (or can reach) the phone.
2. Add a public hostname:
   - **Subdomain:** `agents` · **Domain:** `mirconegri.com`
   - **Service:** `http://<PHONE-LAN-IP>:3010`
3. Reserve the phone's LAN address in your router (DHCP reservation) so the
   tunnel origin never drifts.
4. Verify `https://agents.mirconegri.com/health` returns `{"ok":true,...}`,
   then open the UI and sign in with your token.

### Troubleshooting

| Symptom | Likely cause |
|---------|--------------|
| Tunnel error on every hostname | The `cloudflared` connector (or the phone) is offline |
| `502` on `office.` only | Tunnel is up but the deployment is stopped, or the origin IP/port is stale |
| `/health` answers on LAN but not via tunnel | Origin points at the wrong address — use the phone's current LAN IP |
| UI loads, agents never start | No AI API key configured — open Settings, add the key, and use Test connection |
| Login keeps failing with `429` | Rate limit: 5 wrong attempts block the IP for 10 minutes — wait, then retry |
| Login works locally but not via tunnel | Cookie `Secure` flag mismatch: set `COOKIE_SECURE=1` behind HTTPS, or check `x-forwarded-proto` |

## Security notes

- Browser access goes through a login screen. The token is compared in
  constant time and exchanged for a random session id stored server-side
  as a SHA-256 hash; the cookie is `HttpOnly` + `SameSite=Strict`, and
  `Secure` whenever the request arrives over HTTPS. The token never
  touches `localStorage` or a URL.
- Login attempts are rate-limited per IP (5 failures → 10-minute block,
  with a small delay on every failure). Scripts may still authenticate
  with the `x-admin-token` header; query-string tokens are rejected.
- A strict Content-Security-Policy (`script-src 'self'`, no inline
  scripts, no framing) plus `nosniff`, `Referrer-Policy: no-referrer`
  and a restrictive `Permissions-Policy` are sent on every response.
- The UI escapes all agent/boss text before rendering and renders Markdown
  through a small allowlist renderer, so agent output cannot inject HTML.
- Agent tools are confined: web fetching refuses private address ranges,
  file tools cannot leave `DATA_DIR/workspace`, and the optional terminal
  runs allowlisted binaries without a shell and without any secrets in
  the environment. The office still trusts the model with the workspace
  itself — treat workspace files as untrusted output and review code
  before running it elsewhere.
- The server caps request bodies at 1 MB, serves only files inside
  `public/`, and sends `no-store` on API responses.
- Anyone with the token is the boss: they can spend your DeepSeek credits.
  Treat the token like a password, and keep it out of git (`.env` is
  git-ignored). Sessions live in memory, so a server restart logs
  everyone out — a feature, not a bug.

## Memory footprint

Measured on the reference workload (full 5-turn job plus a burst of 30
parallel state polls):

| State | RSS |
|-------|-----|
| Idle after boot | ~65 MB |
| Working, steady | ~82 MB |
| Peak during a job | ~91 MB |

Almost all of that is the Node.js runtime baseline; the office itself
keeps bounded state (last 400 messages, capped document context). The
full job also completes with the V8 heap capped at 64 MB
(`node --max-old-space-size=64 server.js`). On a 1 GB device the office
uses under a tenth of the RAM, leaving ample room for Alpine/proot and
the Cloudflare connector.

## Project structure

```
ai-office/
├── server.js          # HTTP server, orchestrator, DeepSeek client, API
├── public/
│   ├── index.html     # UI shell: login, floor plan, chat, deliverable
│   ├── style.css      # Retro-office theme
│   └── app.js         # UI logic (polling, Markdown renderer, agent modal)
├── package.json       # ESM, zero dependencies
├── .env.example       # Documented configuration template
└── data/              # Runtime state (created on first run, git-ignored)
```

## License

MIT

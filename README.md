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
                                │  polling every 2s (x-admin-token)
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
                        └───────────────────│ DeepSeek API         │──┘
                                            │ deepseek-flash       │
                                            └──────────────────────┘
```

1. You assign a task from the web UI.
2. **Alex** (Office Manager) breaks it down and delegates.
3. **Elena** (Analyst & Strategist) structures the analysis in the shared document.
4. **Marco** (Developer & Creator) builds the concrete work on top of it.
5. **Sara** (QA & Critic) reviews, fixes, and polishes.
6. Alex verifies the result and declares `DONE`.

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
  DeepSeek's context caching can reuse the prefix across turns.
- **Anti-loop guardrails.** `MAX_TURNS` caps consecutive turns per run, a
  1.2s pause separates turns, an `AbortController` powers the instant Stop
  button, and malformed JSON triggers one corrective retry before failing
  cleanly with a visible error.
- **Boring persistence.** All state (agents, chat, deliverable, job) lives
  in a single `state.json` under `DATA_DIR`, written atomically
  (temp file + rename) through a serialized write queue.

## The default team

| Agent | Role | Desk | Job |
|-------|------|------|-----|
| 🧭 Alex | Office Manager | Direzione | Receives assignments, delegates, verifies, closes |
| 🔍 Elena | Analyst & Strategist | Scrivania Nord-Ovest | Requirements, architecture, risks, structure |
| 🛠️ Marco | Developer & Creator | Scrivania Sud-Ovest | Code, specs, finished operational content |
| 🧪 Sara | QA & Critic | Angolo Revisione | Bug hunting, gaps, inconsistencies, polish |

Click any desk in the UI to edit name, role, desk, avatar, color, or
instructions — or fire the agent. **+ Assumi Agente** hires a new one with
its own desk and persona.

## Quick start (local)

```bash
git clone <this-repo> ai-office
cd ai-office
cp .env.example .env        # fill in DEEPSEEK_API_KEY and ADMIN_TOKEN
node server.js
```

Open <http://localhost:3010> and enter your `ADMIN_TOKEN` when prompted
(or open `http://localhost:3010/?token=YOUR_TOKEN` once — the UI stores it
in `localStorage` and strips it from the URL).

Generate a token with:

```bash
openssl rand -hex 32
```

## Configuration

All configuration is via environment variables (a `.env` file next to
`server.js` is loaded automatically; real environment variables win).

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3010` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DEEPSEEK_API_KEY` | — | DeepSeek API key (required for agents to work) |
| `DEEPSEEK_MODEL` | `deepseek-flash` | Model sent to the DeepSeek chat endpoint |
| `DEEPSEEK_API_URL` | `https://api.deepseek.com/chat/completions` | Optional endpoint override for testing/proxies |
| `ADMIN_TOKEN` | — | Token required by every `/api/*` route (required) |
| `MAX_TURNS` | `8` | Max consecutive agent turns per run |
| `DATA_DIR` | `./data` | Directory holding `state.json` |

Without `ADMIN_TOKEN` the API fails closed (`503`); without
`DEEPSEEK_API_KEY` the UI loads and explains what is missing, but agents
cannot start working.

## API

All `/api/*` routes require the admin token, sent as the `x-admin-token`
header or as `?token=...`. `/health` is public.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/health` | Liveness check: `{ ok, service, time, running }` |
| `GET` | `/api/state` | Full office state: agents, chat, deliverable, job, config |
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

Each DeepSeek call uses `response_format: { "type": "json_object" }` and
must return:

```json
{
  "desk_status": "Sketching the rollout plan",
  "chat_message": "Structure is ready, Marco — over to you for the details.",
  "deliverable_title": "Coffee subscription launch plan",
  "deliverable_content": "# Coffee subscription launch plan\n\n...",
  "next_agent_id": "marco"
}
```

`next_agent_id` is either an exact colleague id or `"DONE"`.

## Deploy on Homedroid + Cloudflare Tunnel

This is the reference deployment: an Android phone running Homedroid,
with the office reachable at `https://office.mirconegri.com`.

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
   - **Subdomain:** `office` · **Domain:** `mirconegri.com`
   - **Service:** `http://<PHONE-LAN-IP>:3010`
3. Reserve the phone's LAN address in your router (DHCP reservation) so the
   tunnel origin never drifts.
4. Verify `https://office.mirconegri.com/health` returns `{"ok":true,...}`,
   then open the UI and sign in with your token.

### Troubleshooting

| Symptom | Likely cause |
|---------|--------------|
| Tunnel error on every hostname | The `cloudflared` connector (or the phone) is offline |
| `502` on `office.` only | Tunnel is up but the deployment is stopped, or the origin IP/port is stale |
| `/health` answers on LAN but not via tunnel | Origin points at the wrong address — use the phone's current LAN IP |
| UI loads, agents never start | `DEEPSEEK_API_KEY` missing or invalid — check the banner and server log |
| `401` on every API call | Wrong `ADMIN_TOKEN` in the browser; clear `localStorage` and re-enter it |

## Security notes

- Every `/api/*` route requires `ADMIN_TOKEN`, compared in constant time.
  Keep it long, random, and out of git (`.env` is git-ignored).
- The UI escapes all agent/boss text before rendering and renders Markdown
  through a small allowlist renderer, so agent output cannot inject HTML.
- The server caps request bodies at 1 MB, serves only files inside
  `public/`, and sends `no-store` on API responses.
- Anyone with the token is the boss: they can spend your DeepSeek credits.
  Treat the token like a password.

## Project structure

```
ai-office/
├── server.js          # HTTP server, orchestrator, DeepSeek client, API
├── public/
│   └── index.html     # Single-file UI (floor plan, chat, deliverable)
├── package.json       # ESM, zero dependencies
├── .env.example       # Documented configuration template
└── data/              # Runtime state (created on first run, git-ignored)
```

## License

MIT

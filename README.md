# Twiggy Genie

India AI Open Round 2 · AI Engineer

## Local setup

Use Node 22.20+ and npm. Run `npm ci`, copy `.env.example` to `.env.local` if absent, then run `npm run dev`. Open http://localhost:3000 and check /api/health for process liveness. The initial page and tests work without credentials.

In [Supabase](https://supabase.com/dashboard), create a project and copy the project URL and sb_publishable_ key from Connect into the first two settings. Restart the dev server after edits. Only use the publishable key in public settings. Later, add a server-only Supabase secret key for evaluation user creation and a [Groq key](https://console.groq.com/keys) for chat. Keep .env.local private. No database password or Vercel token is needed by the current app.

Run `npm run check` for lint, TypeScript, tests and production build.

## Progress

- [x] Local Next.js foundation, public configuration validation and health route
- [ ] [Authentication and profiles](docs/FREEBUFF-01.md)
- [ ] Official data import, commerce and isolation tests
- [ ] Remote MCP and confirmation checks
- [ ] Genie chat, live cart and tracking
- [ ] 25+ evaluations, deployment and submission checks

See [architecture](ARCHITECTURE.md). The official dataset is pending.

## AI usage log

- Codex drafted the architecture, scaffolded the application and prepared the authentication task and configuration tests.

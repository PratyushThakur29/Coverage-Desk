# Coverage Desk

Analysts publish stock calls; relationship managers (RMs) see how those calls are doing on their clients' holdings and get alerted the moment a call changes.

**Demo video:** https://drive.google.com/file/d/1K5MrIJO96o20yWoVSasMKahUC4HoPXMV/view?usp=sharing

## Run it

```bash
docker compose up --build
```

Then open http://localhost:3000. The app container runs the migrations, imports `data/*.csv` (idempotent, so it runs safely on every start) and serves the app.

Optional: copy `.env.example` to `.env` and set `OPENROUTER_API_KEY` (or `OLLAMA_URL`) to get LLM-written client summaries. Without a key the app still runs and the summary falls back to a template.

### Test logins

All passwords are `password`.

| Role | Email |
|---|---|
| Analyst | `manish.gupta@example.in`, `shreya.iyer@example.in` (and the other analysts in `data/users.csv`) |
| RM | `priya.nair@example.in`, `arjun.mehta@example.in` (and the other RMs) |
| Fund manager | `ritu.agarwal@example.in` |
| Guest | `guest@example.in` |

## Develop

```bash
npm install
docker compose up -d db        # just Postgres on localhost:5432
npm run setup                  # migrate + import
npm run dev                    # API on :3000, Vite on :5173
npm test                       # unit tests + API tests (API tests skip if no DB)
npm run check                  # TypeScript strict, server and client
```

`IMPORT_VERBOSE=1 npm run import` prints every dropped, merged or fixed row. The same log is in the `import_log` table and on the **Import log** tab when you sign in as the fund manager.

## Layout

| Path | What |
|---|---|
| `shared/performance.ts` | Call performance as pure functions: split/bonus adjustment, return, distance to target, target hit within horizon |
| `scripts/import.ts`, `scripts/clean.ts` | CSV import and the cleaning rules |
| `db/schema.ts`, `drizzle/` | Drizzle schema and migrations |
| `server/policy.ts` | Who may do what; every route checks it |
| `server/calls.ts` | Publish / replace / withdraw with optimistic locking, alert creation |
| `server/hub.ts`, `client/src/live.ts` | WebSocket alerts, one alert across tabs, catch-up after being offline |
| `server/ai.ts` | Client summary (OpenRouter, Ollama, or template) |
| `client/` | React + Vite + Tailwind + TanStack Query |
| `tests/` | Vitest: performance maths, cleaning rules, access rules, the two-analyst race |

## How the key rules work

- **Access rules** live in `server/policy.ts` and are enforced on every API route. RMs' client queries are always filtered by their user id on the server. Guests get a 403 on all client data, and the calls endpoint filters out anything published less than 7 days before "today" (Indian calendar date).
- **Two analysts at once:** a replace runs `UPDATE calls SET status='replaced', version=version+1 WHERE id=$1 AND status='active' AND version=$expected`. Postgres row-locks the call, so the second analyst's update re-checks the condition after the first commits, matches nothing and returns **409 "This call has changed"**. Two unique indexes (one live call per stock, a call can only be replaced once) back this up.
- **Alerts:** inside the same transaction, one alert row is created per RM with a client holding the stock. After commit it's pushed over WebSocket to all of that RM's tabs. The browser takes a Web Lock per alert id, so only one tab shows it. On (re)connect each tab fetches unread alerts, which covers being offline.
- **Performance:** prices are stored as traded. A call's entry and target are converted to the same share terms as the price being compared, using the corporate actions between the two dates. Everything is keyed on ISIN, so a ticker change doesn't matter. See `tests/performance.test.ts`.

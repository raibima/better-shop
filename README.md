# BetterShop (POC)

BetterShop is a Chrome extension that filters Shopee Indonesia (shopee.co.id) search results.
An AI model judges if each result is relevant to your search. The extension dims or hides the results that are not relevant.

This is a proof of concept. It has no auth and no signups.

## How it works

```
shopee.co.id search page
  └─ content script: reads the query (?keyword=) and each product card (title, price, other text)
       └─ background service worker: POST {query, items} to the backend
            └─ backend on Vercel (/api/judge): asks the model one question per item
                 └─ TypeSafe AI Jev ("typesafe-ai/jev") on Vercel AI Gateway
       ◄─ verdicts: [{id, relevant, probability}]
  └─ content script: dims or hides the not-relevant cards, shows a badge with a "Show all" button
```

- **Model.** The default model is TypeSafe AI Jev (`typesafe-ai/jev`), a decision model on
  [Vercel AI Gateway](https://vercel.com/ai-gateway/models/jev). The backend calls it with the AI SDK
  [`experimental_decide`](https://ai-sdk.dev/docs/ai-sdk-core/decisions) API. For each item it asks one
  boolean question ("Is this product what the shopper wants?") and gets the probability of "true".
  Items below `RELEVANCE_THRESHOLD` (default 0.5) are not relevant.
- **Pluggable provider.** All judges implement the `RelevanceJudge` interface in
  `backend/src/types.ts`. To use a different AI Gateway decision model, set `DECISION_MODEL`.
  To add a different kind of provider, implement `RelevanceJudge` and register it in
  `backend/src/judges/index.ts`.
- **Fail open.** If the model fails for an item, the item stays visible.
- **API keys.** Keys stay in the backend (Vercel env vars). The extension has no keys.

## Folders

| Folder       | Contents                                                     |
| ------------ | ------------------------------------------------------------ |
| `backend/`   | Vercel Functions (`api/judge.ts`, `api/health.ts`), judges, tests |
| `extension/` | Chrome extension (Manifest V3), unit tests, end-to-end test  |

## Setup

### 1. Deploy the backend to Vercel

1. In Vercel, select **Add New > Project** and import this repository.
2. Set **Root Directory** to `backend`. Keep the framework preset **Other**.
3. Select **Deploy**.
4. Enable AI Gateway for your Vercel team (Vercel dashboard > **AI Gateway**). Deployed functions
   authenticate to AI Gateway with Vercel OIDC, so you do not need an API key on Vercel.
   If you prefer a key, create one in **AI Gateway > API Keys** and add it as the env var
   `AI_GATEWAY_API_KEY` (Project > **Settings > Environment Variables**).
5. Optional env vars (see `backend/.env.example`):
   - `DECISION_MODEL` (default `typesafe-ai/jev`)
   - `RELEVANCE_THRESHOLD` (default `0.5`)
   - `JUDGE_CONCURRENCY` (default `10`)
   - `JUDGE_PROVIDER` (`decision` by default; `keyword` is an offline judge for tests)
6. Open `https://<your-project>.vercel.app/api/health`. It must show `{"ok":true,"judge":"typesafe-ai/jev"}`.

With the Vercel CLI, you can do the same:

```sh
cd backend
npm install
vercel link
vercel deploy --prod
```

### 2. Load the unpacked extension in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Select **Load unpacked** and select the `extension/` folder.
4. Select the BetterShop icon in the toolbar. The settings page opens.
5. Set **Backend URL** to your Vercel URL, for example `https://<your-project>.vercel.app`. Select **Save**.
   (For a custom domain, Chrome asks for access to that domain. Select **Allow**.)
6. Go to `https://shopee.co.id/search?keyword=laptop`. Shopee may ask you to log in first.
   After a short time, the not-relevant results are dimmed. The badge at the bottom right shows the count.
   Select **Show all** to show all results again.

After you change the extension code, select the reload icon on the BetterShop card in `chrome://extensions`, then reload the Shopee tab.

## Local development

```sh
# Backend: runs the same handlers as Vercel on http://localhost:3000
cd backend
npm install
cp .env.example .env.local        # then set AI_GATEWAY_API_KEY
npx tsx --env-file=.env.local scripts/dev-server.ts
# Or, with no model calls (offline keyword judge):
JUDGE_PROVIDER=keyword npm run dev

# Test the API
curl -X POST http://localhost:3000/api/judge -H 'content-type: application/json' \
  -d '{"query":"laptop","items":[{"id":"1","title":"Laptop ASUS Vivobook 14"},{"id":"2","title":"Stiker keyboard"}]}'
```

The extension default backend URL is `http://localhost:3000`, so a local backend works with no change to the settings.

## Tests

```sh
cd backend && npm test && npm run typecheck     # judges, validation, handler (with a fake model)
cd extension && npm install && npm test         # card extraction (jsdom)

# End-to-end: real Chromium with the extension and a fake Shopee page.
# Needs Playwright and the backend in keyword mode on port 3000.
(cd backend && JUDGE_PROVIDER=keyword npm run dev) &
node extension/test/e2e.cjs
```

## API

`POST /api/judge`

```json
{ "query": "laptop", "items": [{ "id": "111.1001", "title": "Laptop ASUS Vivobook 14", "price": "Rp7.499.000", "details": "Jakarta Barat" }] }
```

Response:

```json
{ "model": "typesafe-ai/jev", "verdicts": [{ "id": "111.1001", "relevant": true, "probability": 0.93 }] }
```

Limits: max 60 items for each request, title max 300 characters, details max 500 characters.

## Known limits of this POC

- **No auth.** Anyone who knows the backend URL can call it and use your AI Gateway credits.
  Before you share the URL, add auth or rate limits (for example, Vercel Firewall rate limits).
- **Shopee page structure.** Shopee changes its HTML often and uses generated class names. The extension
  finds cards by their product link pattern (`-i.<shop>.<item>` or `/product/<shop>/<item>`), not by
  class names. If Shopee changes the link pattern, update `extension/src/extract.js`.
  The selectors are tested on a copy of the Shopee structure, not on the live site (the live search page needs a login).
- **Cost and speed.** The backend makes one model call for each product card (Jev reads one state as one input).
  A page of 60 results is 60 calls, run in parallel (10 at a time by default).
- **No cache on the backend.** The extension keeps verdicts for the current query in memory only.

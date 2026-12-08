/**
 * Local development server. It runs the same handlers as the Vercel Functions.
 * Usage: npm run dev   (listens on http://localhost:3000)
 * Use `vercel dev` instead if you want the full Vercel runtime.
 */
import { createServer } from 'node:http';
import { handleJudge, handleOptions } from '../src/handler.js';
import { GET as health } from '../api/health.js';

const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const request = new Request(url, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });

  let response: Response;
  if (url.pathname === '/api/judge' && req.method === 'OPTIONS') response = handleOptions();
  else if (url.pathname === '/api/judge' && req.method === 'POST') response = await handleJudge(request);
  else if (url.pathname === '/api/health') response = health();
  else response = Response.json({ error: 'Not found' }, { status: 404 });

  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => {
  console.log(`BetterShop backend on http://localhost:${port} (provider: ${process.env.JUDGE_PROVIDER ?? 'decision'})`);
});

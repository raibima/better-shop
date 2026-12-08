import { createJudgeFromEnv } from './judges/index.js';
import { LIMITS, parseJudgeRequest, ValidationError } from './validate.js';
import type { RelevanceJudge } from './types.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

export function handleOptions(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** POST /api/judge. Body: { query, items }. Response: { model, verdicts }. */
export async function handleJudge(request: Request, judge: RelevanceJudge = createJudgeFromEnv()): Promise<Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    return json({ error: 'Content-Type must be application/json.' }, 415);
  }
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > LIMITS.maxBodyBytes) return json({ error: 'Body is too large.' }, 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > LIMITS.maxBodyBytes) return json({ error: 'Body is too large.' }, 413);

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Body must be valid JSON.' }, 400);
  }

  let parsed;
  try {
    parsed = parseJudgeRequest(body);
  } catch (error) {
    if (error instanceof ValidationError) return json({ error: error.message }, 400);
    throw error;
  }

  if (parsed.items.length === 0) return json({ model: judge.name, verdicts: [] });

  try {
    const verdicts = await judge.judge(parsed.query, parsed.items, { abortSignal: request.signal });
    const failed = verdicts.filter((v) => v.error);
    if (failed.length > 0) {
      console.error(`judge: ${failed.length}/${verdicts.length} items failed. First error: ${failed[0]!.error}`);
    }
    return json({ model: judge.name, verdicts });
  } catch (error) {
    console.error('judge failed', error);
    return json({ error: 'The relevance judge failed.' }, 502);
  }
}

import { createJudgeFromEnv } from '../src/judges/index.js';

export function GET(): Response {
  let body: Record<string, unknown>;
  try {
    body = { ok: true, judge: createJudgeFromEnv().name };
  } catch (error) {
    body = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return Response.json(body, { headers: { 'Access-Control-Allow-Origin': '*' } });
}

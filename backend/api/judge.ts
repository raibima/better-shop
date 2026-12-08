import { handleJudge, handleOptions } from '../src/handler.js';

export function OPTIONS(): Response {
  return handleOptions();
}

export function POST(request: Request): Promise<Response> {
  return handleJudge(request);
}

import type { NextApiRequest, NextApiResponse } from 'next';

import { parseCspReports } from '../../lib/csp-report';

/**
 * Receives Content-Security-Policy violation reports (report-uri / report-to in next.config.ts)
 * and logs them, so the report-only policy can be checked before it is enforced.
 * Public, like any CSP report endpoint: the body is capped and logging is throttled.
 */

export const config = { api: { bodyParser: false } };

export const MAX_REPORT_BODY_BYTES = 64 * 1024;
const MAX_LOGGED_PER_MINUTE = 60;

let windowStart = 0;
let loggedInWindow = 0;

function mayLog(now: number): boolean {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    loggedInWindow = 0;
  }
  loggedInWindow += 1;
  return loggedInWindow <= MAX_LOGGED_PER_MINUTE;
}

async function readBody(req: NextApiRequest): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_REPORT_BODY_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_REPORT_BODY_BYTES) {
    res.setHeader('Connection', 'close');
    return res.status(413).end();
  }
  const raw = await readBody(req);
  if (raw === null) {
    res.setHeader('Connection', 'close');
    return res.status(413).end();
  }
  for (const violation of parseCspReports(raw)) {
    if (!mayLog(Date.now())) break;
    console.warn(JSON.stringify({ event: 'csp-violation', ...violation }));
  }
  return res.status(204).end();
}

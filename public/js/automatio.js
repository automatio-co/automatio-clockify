/** Automatio's agent, over its REST API with the person's own key. */
import { AUTOMATIO_API } from './config.js';

const TIMEOUT_MS = 60_000;

export const FINISHED = ['completed', 'failed', 'cancelled', 'awaiting_input'];

/** Automatio refused, in its own words. */
export class Refused extends Error {
  constructor(message, { status, retryAfter } = {}) {
    super(message);
    this.name = 'Refused';
    Object.assign(this, { status, retryAfter });
  }
}

/** The request did not arrive, or its answer did not. */
export class ConnectionLost extends Error {
  constructor() {
    super('The connection to Automatio was lost.');
    this.name = 'ConnectionLost';
  }
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(key, path, body, get = fetch) {
  let response;
  let answer;
  try {
    response = await get(`${AUTOMATIO_API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answer = await response.json().catch(() => null);
  } catch {
    throw new ConnectionLost();
  }
  if (response.ok && answer) return answer;
  if (response.ok || (response.status >= 500 && !answer?.error)) throw new ConnectionLost();
  if (response.status === 401) throw new Refused('Automatio did not accept this key.', { status: 401 });
  const said = [answer?.error, answer?.remedy?.action].filter((part) => typeof part === 'string' && part);
  throw new Refused(said.join(' ') || `Automatio answered with status ${response.status}.`, {
    status: response.status,
    retryAfter: Number(response.headers?.get('retry-after')) || undefined,
  });
}

/** Whether a key can do what this page needs, before it is kept. */
export async function checkKey(key, get) {
  if (!/^aut_\w+$/.test(key)) throw new Refused('A key starts with aut_ and has no spaces. Copy it again from the API Keys page.');
  const { capabilities } = await request(key, '/me', null, get);
  if (!capabilities?.agent?.granted) {
    throw new Refused('This key may not run tasks. Make one with "Agent runs" ticked.');
  }
}

/**
 * Start a task. The same `id` gives the task that is already running, so a lost
 * answer is asked for again and never starts (or bills) a second task.
 */
export async function startTask(key, goal, id, { get, pause = 2000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { jobId } = await request(key, '/agent', { goal, idempotencyKey: id }, get);
      if (!jobId) throw new ConnectionLost();
      return jobId;
    } catch (error) {
      if (!(error instanceof ConnectionLost) || attempt === 3) throw error;
      await wait(attempt * pause);
    }
  }
}

/** Read a task: `{ status, result?, creditsSpent? }`. */
export const readTask = (key, jobId, get) => request(key, `/agent/${encodeURIComponent(jobId)}`, null, get);

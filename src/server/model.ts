import { AppError } from '../domain/contracts.js';

export type ModelConfig = { url: string; name: string; key?: string };
export type Fetcher = typeof fetch;

/** Local-only transport. No hosted provider or paid fallback exists. */
export class LocalModel {
  private endpoint: URL;
  constructor(private config: ModelConfig, private fetcher: Fetcher = fetch) {
    const base = new URL(config.url);
    if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(base.hostname) || base.username || base.password || base.search || base.hash) {
      throw new Error('Model URL must be an HTTP loopback endpoint without credentials or query parameters.');
    }
    if (!config.name.trim()) throw new Error('An explicit local model name is required.');
    this.endpoint = new URL(`${base.pathname.replace(/\/$/, '')}/chat/completions`, base.origin);
  }
  async reply(message: string): Promise<{ text: string; provider: 'local'; model: string }> {
    let response: Response;
    try {
      response = await this.fetcher(this.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json', ...(this.config.key ? { Authorization: `Bearer ${this.config.key}` } : {}) },
        body: JSON.stringify({ model: this.config.name, stream: false, max_tokens: 120, temperature: 0.3,
          messages: [
            { role: 'system', content: 'You are a German practice partner in a home. Reply in simple German, at most two short sentences. Help arrange an appointment. Use fictional details only. Do not claim to grade grammar or award a language level. If unclear, ask a short clarification question.' },
            { role: 'user', content: message },
          ],
        }),
      });
    } catch { throw new AppError(503, 'MODEL_UNAVAILABLE', 'The configured local model is not responding. No fallback was used.'); }
    if (!response.ok) throw new AppError(503, 'MODEL_UNAVAILABLE', 'The local model rejected the request.');
    // Bound a bad or misconfigured server response before parsing it.
    const reader = response.body?.getReader();
    if (!reader) throw new AppError(502, 'MODEL_RESPONSE', 'The local model returned an empty response.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > 32_768) { await reader.cancel(); throw new Error('Too large'); }
        chunks.push(part.value);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { choices?: { message?: { content?: unknown } }[] };
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new Error('Invalid content');
      return { text: text.trim(), provider: 'local', model: this.config.name };
    } catch { throw new AppError(502, 'MODEL_RESPONSE', 'The local model returned an invalid response.'); }
    finally { reader.releaseLock(); }
  }
}

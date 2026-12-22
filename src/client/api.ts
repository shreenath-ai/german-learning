/** Headless integration client. No layout, components, styles or UI behavior. */
export class DeutschVerseClient {
  constructor(private baseUrl: string, private token?: string) {}
  setToken(token: string | undefined) { this.token = token; }
  async request<T>(path: string, method = 'GET', data?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    if (!path.startsWith('/api/')) throw new Error('Only API-relative paths are accepted.');
    const response = await fetch(new URL(path, this.baseUrl), {
      method,
      headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...extraHeaders },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json() as T & { error?: { code: string; message: string } };
    if (!response.ok) throw Object.assign(new Error(result.error?.message ?? 'Request failed'), { code: result.error?.code, status: response.status });
    return result;
  }
}

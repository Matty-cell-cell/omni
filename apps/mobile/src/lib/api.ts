import { Platform } from 'react-native';
import type { AuthResponse } from '@omni/shared';
import { API_URL } from './config';
import { secureStore } from './storage';

/** An error the server explained. `message` is written for people and safe to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly retryAfter: number | null = null,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }

  get isNetwork() {
    return this.status === 0;
  }
}

const REFRESH_KEY = 'refreshToken';

type Listener = (signedIn: boolean) => void;

/**
 * Holds the short-lived access token in memory and the refresh token in secure storage.
 * Concurrent 401s share one refresh; a failed refresh signs the person out.
 */
class TokenManager {
  private access: string | null = null;
  private refreshing: Promise<string | null> | null = null;
  private listeners = new Set<Listener>();

  get accessToken() {
    return this.access;
  }

  onChange(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  async setSession(res: Pick<AuthResponse, 'accessToken' | 'refreshToken'>) {
    this.access = res.accessToken;
    await secureStore.set(REFRESH_KEY, res.refreshToken);
    this.listeners.forEach((l) => l(true));
  }

  async clear() {
    this.access = null;
    await secureStore.remove(REFRESH_KEY);
    this.listeners.forEach((l) => l(false));
  }

  async hasStoredSession() {
    return !!(await secureStore.get(REFRESH_KEY));
  }

  /** Gets a fresh access token. Returns null (and signs out) if the session is gone. */
  refresh(): Promise<string | null> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const refreshToken = await secureStore.get(REFRESH_KEY);
      if (!refreshToken) return null;
      try {
        const res = await fetch(`${API_URL}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (res.status === 401 || res.status === 400) {
          await this.clear();
          return null;
        }
        if (!res.ok) throw new ApiError(res.status, 'refresh_failed', 'Couldn’t reach OMNI. Check your connection.');
        const body = (await res.json()) as AuthResponse;
        this.access = body.accessToken;
        await secureStore.set(REFRESH_KEY, body.refreshToken);
        return body.accessToken;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }
}

export const tokens = new TokenManager();

async function parseError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; fields?: Record<string, string>; retryAfter?: number } & Record<string, unknown> } = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const e = body.error ?? {};
  const fallback =
    res.status >= 500 ? 'Something went wrong on our side. Please try again.' : res.status === 404 ? 'That doesn’t exist, or you can’t see it.' : 'That didn’t work.';
  const { code, message, fields, retryAfter, ...extra } = e;
  return new ApiError(res.status, code ?? 'error', message ?? fallback, fields ?? {}, retryAfter ?? null, extra);
}

interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Skip the Authorization header (sign-in, invites preview). */
  anonymous?: boolean;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: RequestOptions['query']) {
  const qs = query
    ? Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  return `${API_URL}/api/v1${path}${qs ? `?${qs}` : ''}`;
}

async function send(method: string, path: string, body: unknown, opts: RequestOptions, retried = false): Promise<Response> {
  const headers: Record<string, string> = {};
  if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  if (!opts.anonymous) {
    const token = tokens.accessToken ?? (await tokens.refresh());
    if (token) headers.authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network', 'You’re offline or OMNI can’t be reached. We’ll keep trying.');
  }
  if (res.status === 401 && !opts.anonymous && !retried) {
    const fresh = await tokens.refresh();
    if (fresh) return send(method, path, body, opts, true);
  }
  return res;
}

export async function api<T = unknown>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const res = await send(method, path, body, opts);
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(path: string, query?: RequestOptions['query'], opts: Omit<RequestOptions, 'query'> = {}) => api<T>('GET', path, undefined, { ...opts, query });

/** A file picked on the device, ready to upload. On the web `file` holds the browser File. */
export interface LocalFile {
  uri: string;
  name: string;
  mimeType: string;
  size?: number | null;
  file?: Blob | null;
  width?: number;
  height?: number;
}

/** Multipart upload with progress where the platform supports it. */
export async function upload<T>(path: string, file: LocalFile, fields: Record<string, string> = {}, onProgress?: (fraction: number) => void): Promise<T> {
  const build = async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    if (Platform.OS === 'web') {
      const blob = file.file ?? (await (await fetch(file.uri)).blob());
      form.append('file', blob, file.name);
    } else {
      // React Native's FormData accepts a { uri, name, type } descriptor and streams the file.
      form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
    }
    return form;
  };
  const attempt = (form: FormData, token: string | null) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', buildUrl(path));
      if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
      xhr.onerror = () => reject(new ApiError(0, 'network', 'The upload failed. Check your connection and try again.'));
      xhr.send(form);
    });
  let res = await attempt(await build(), tokens.accessToken ?? (await tokens.refresh()));
  if (res.status === 401) {
    const fresh = await tokens.refresh();
    if (fresh) res = await attempt(await build(), fresh);
  }
  if (res.status >= 200 && res.status < 300) return JSON.parse(res.text) as T;
  throw await parseError(new Response(res.text, { status: res.status }));
}

/** Absolute URL for media paths returned by the server. */
export function mediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//.test(url)) return url;
  return `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return 'Something went wrong. Please try again.';
}

import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Embed } from '@omni/shared';

/**
 * Fetches OpenGraph metadata for link previews, guarding against SSRF:
 * only http(s), only public addresses (checked at connect time so DNS
 * rebinding can't slip through), small bodies, short timeouts, few redirects.
 */

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
  return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff');
}

function guardedLookup(allowPrivate: boolean): net.LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: false }, (err, address, family) => {
      if (err) return callback(err, '', 0);
      if (!allowPrivate && isPrivateAddress(address as string)) {
        return callback(new Error('blocked private address'), '', 0);
      }
      callback(null, address as string, family);
    });
  };
}

interface FetchResult {
  status: number;
  contentType: string;
  body: Buffer;
  finalUrl: string;
}

export function safeFetch(url: string, opts: { allowPrivate: boolean; maxBytes: number; accept: string; redirects?: number; timeoutMs?: number }): Promise<FetchResult> {
  const redirects = opts.redirects ?? 3;
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error('bad url'));
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new Error('bad protocol'));
    if (u.username || u.password) return reject(new Error('credentials in url'));
    if (!opts.allowPrivate && net.isIP(u.hostname) && isPrivateAddress(u.hostname)) return reject(new Error('blocked private address'));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(
      u,
      {
        method: 'GET',
        lookup: guardedLookup(opts.allowPrivate),
        timeout: opts.timeoutMs ?? 5000,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; OMNI-LinkPreview/1.0)',
          accept: opts.accept,
          'accept-language': 'en',
        },
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects <= 0) return reject(new Error('too many redirects'));
          const next = new URL(res.headers.location, u).toString();
          safeFetch(next, { ...opts, redirects: redirects - 1 }).then(resolve, reject);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (c: Buffer) => {
          total += c.length;
          if (total > opts.maxBytes) {
            // Enough for metadata; stop reading.
            chunks.push(c.subarray(0, Math.max(0, c.length - (total - opts.maxBytes))));
            res.destroy();
            return;
          }
          chunks.push(c);
        });
        const done = () =>
          resolve({ status, contentType: String(res.headers['content-type'] ?? ''), body: Buffer.concat(chunks), finalUrl: u.toString() });
        res.on('end', done);
        res.on('close', done);
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function metaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
    const tag = re.exec(html)?.[0];
    if (!tag) continue;
    const content = /content=["']([^"']*)["']/i.exec(tag)?.[1];
    if (content) return decodeEntities(content.trim());
  }
  return null;
}

export function parseOpenGraph(html: string, pageUrl: string): Embed | null {
  const head = html.slice(0, 300_000);
  const title = metaContent(head, ['og:title', 'twitter:title']) ?? (/<title[^>]*>([^<]{1,300})<\/title>/i.exec(head)?.[1] ? decodeEntities(/<title[^>]*>([^<]{1,300})<\/title>/i.exec(head)![1]!.trim()) : null);
  const description = metaContent(head, ['og:description', 'twitter:description', 'description']);
  const siteName = metaContent(head, ['og:site_name']) ?? new URL(pageUrl).hostname.replace(/^www\./, '');
  const imageRaw = metaContent(head, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
  let image: Embed['image'] = null;
  if (imageRaw) {
    try {
      const abs = new URL(imageRaw, pageUrl);
      if (abs.protocol === 'https:' || abs.protocol === 'http:') {
        const w = Number(metaContent(head, ['og:image:width']));
        const h = Number(metaContent(head, ['og:image:height']));
        image = { url: abs.toString(), width: Number.isFinite(w) && w > 0 ? w : null, height: Number.isFinite(h) && h > 0 ? h : null };
      }
    } catch {
      /* ignore */
    }
  }
  if (!title && !description && !image) return null;
  return {
    url: pageUrl,
    type: 'link',
    title: title ? title.slice(0, 256) : null,
    description: description ? description.slice(0, 350) : null,
    siteName: siteName ? siteName.slice(0, 100) : null,
    image,
  };
}

export async function fetchLinkPreview(url: string, allowPrivate: boolean): Promise<Embed | null> {
  const res = await safeFetch(url, { allowPrivate, maxBytes: 512_000, accept: 'text/html,application/xhtml+xml,image/*;q=0.8' });
  if (res.status < 200 || res.status >= 300) return null;
  if (res.contentType.startsWith('image/')) {
    return { url, type: 'image', title: null, description: null, siteName: null, image: { url, width: null, height: null } };
  }
  if (!res.contentType.includes('html')) return null;
  return parseOpenGraph(res.body.toString('utf8'), url);
}

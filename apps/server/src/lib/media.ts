import sharp, { type Metadata } from 'sharp';
import { hmac, safeEqual } from './crypto';

sharp.cache(false);
sharp.concurrency(2);

export type ImagePurpose = 'avatar' | 'banner' | 'server_icon' | 'server_banner' | 'group_icon';

const PURPOSE_SIZE: Record<ImagePurpose, { width: number; height: number }> = {
  avatar: { width: 256, height: 256 },
  group_icon: { width: 256, height: 256 },
  server_icon: { width: 256, height: 256 },
  banner: { width: 1200, height: 480 },
  server_banner: { width: 1200, height: 480 },
};

/** Profile and server images. Animated input stays animated, for everyone. */
export async function processProfileImage(input: Buffer, purpose: ImagePurpose): Promise<Buffer> {
  const meta = await sharp(input, { animated: true }).metadata();
  const animated = (meta.pages ?? 1) > 1;
  const { width, height } = PURPOSE_SIZE[purpose];
  return sharp(input, { animated, limitInputPixels: 80_000_000 })
    .rotate()
    .resize(width, height, { fit: 'cover', position: 'attention' })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();
}

export interface ProcessedImage {
  /** Re-encoded original with location and camera metadata removed (null = keep upload as-is). */
  original: Buffer | null;
  preview: Buffer | null;
  width: number;
  height: number;
  extension: string;
}

const MAX_PREVIEW = 1280;

/** Attachment images: strip EXIF (GPS!) from the original and build a light preview. */
export async function processAttachmentImage(input: Buffer, contentType: string): Promise<ProcessedImage | null> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { animated: true, limitInputPixels: 120_000_000 }).metadata();
  } catch {
    return null;
  }
  if (!meta.width || !meta.height) return null;
  const animated = (meta.pages ?? 1) > 1;
  // EXIF orientation swaps the visible dimensions.
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = rotated ? meta.height : meta.width;
  const height = rotated ? meta.width : (meta.pageHeight ?? meta.height);

  if (animated) {
    // Keep animations untouched; GIF/WebP carry no location data in practice.
    return { original: null, preview: null, width, height, extension: meta.format === 'gif' ? 'gif' : 'webp' };
  }

  let original: Buffer | null = null;
  let extension: string = meta.format ?? 'bin';
  if (meta.format === 'jpeg' || meta.format === 'heif') {
    original = await sharp(input).rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    extension = 'jpg';
  } else if (meta.format === 'png') {
    original = await sharp(input).rotate().png({ compressionLevel: 8 }).toBuffer();
  } else if (meta.format === 'webp') {
    original = await sharp(input).rotate().webp({ quality: 90 }).toBuffer();
  } else if (contentType.startsWith('image/')) {
    return null;
  }

  const needsPreview = width > MAX_PREVIEW || height > MAX_PREVIEW || input.length > 400_000;
  const preview = needsPreview
    ? await sharp(input).rotate().resize(MAX_PREVIEW, MAX_PREVIEW, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
    : null;
  return { original, preview, width, height, extension };
}

/**
 * Attachment URLs are signed and expire, so links to private conversations
 * stop working when shared outside them. Expiry is rounded to the day so the
 * same URL is reused (and cached) for a while.
 */
export class MediaUrls {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  public(key: string | null | undefined): string | null {
    return key ? `${this.baseUrl}/media/${key}` : null;
  }

  signed(key: string | null | undefined, now = Date.now()): string | null {
    if (!key) return null;
    const day = 86_400_000;
    const expires = Math.floor((Math.floor(now / day) * day + 8 * day) / 1000);
    const sig = hmac(this.secret, `${key}:${expires}`);
    return `${this.baseUrl}/media/${key}?ex=${expires}&sig=${sig}`;
  }

  verify(key: string, ex: string | undefined, sig: string | undefined): boolean {
    if (!ex || !sig || !/^\d{1,12}$/.test(ex)) return false;
    if (Number(ex) * 1000 < Date.now()) return false;
    return safeEqual(hmac(this.secret, `${key}:${ex}`), sig);
  }

  /** External images (link previews) go through our proxy so viewers' IPs aren't exposed to third parties. */
  proxied(url: string | null | undefined): string | null {
    if (!url) return null;
    const sig = hmac(this.secret, `proxy:${url}`);
    return `${this.baseUrl}/media-proxy?url=${encodeURIComponent(url)}&sig=${sig}`;
  }

  verifyProxy(url: string, sig: string): boolean {
    return safeEqual(hmac(this.secret, `proxy:${url}`), sig);
  }
}

/** Public folders hold profile and server images. Everything else needs a signature. */
export function isPublicKey(key: string): boolean {
  return /^(avatars|banners|icons|server-banners|group-icons)\//.test(key);
}

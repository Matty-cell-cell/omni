import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Limits as L } from '@omni/shared';
import type { Ctx } from '../context';
import { ApiError, badRequest, rateLimited } from '../lib/errors';
import { processAttachmentImage, processProfileImage, type ImagePurpose } from '../lib/media';
import { Limits } from '../lib/ratelimit';
import { safeFilename } from '../lib/storage';
import { toAttachment, type AttachmentRow } from './serialize';

const PROFILE_FOLDERS: Record<ImagePurpose, string> = {
  avatar: 'avatars',
  banner: 'banners',
  server_icon: 'icons',
  server_banner: 'server-banners',
  group_icon: 'group-icons',
};

async function spool(ctx: Ctx, file: Readable, maxBytes: number): Promise<string> {
  const dir = path.join(ctx.config.DATA_DIR, 'tmp');
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${ctx.ids.next()}.upload`);
  let size = 0;
  file.on('data', (c: Buffer) => {
    size += c.length;
    if (size > maxBytes) file.destroy(new ApiError(413, 'too_large', `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`));
  });
  try {
    await pipeline(file, createWriteStream(tmp));
  } catch (e) {
    await rm(tmp, { force: true });
    if (e instanceof ApiError) throw e;
    if ((file as Readable & { truncated?: boolean }).truncated) throw new ApiError(413, 'too_large', `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    throw e;
  }
  if ((file as Readable & { truncated?: boolean }).truncated) {
    await rm(tmp, { force: true });
    throw new ApiError(413, 'too_large', `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  return tmp;
}

/** Profile, banner, server icon and group icon images. Returns the storage key. */
export async function uploadProfileImage(ctx: Ctx, userId: string, purpose: ImagePurpose, file: Readable): Promise<string> {
  const wait = ctx.limiter.take(`upload:${userId}`, Limits.upload);
  if (wait) throw rateLimited(wait);
  const tmp = await spool(ctx, file, 15 * 1024 * 1024);
  try {
    const input = await readFile(tmp);
    let out: Buffer;
    try {
      out = await processProfileImage(input, purpose);
    } catch {
      throw badRequest('That image couldn’t be read. Try a JPEG, PNG, GIF or WebP.');
    }
    // Keys carry the uploader, so nobody can point their profile at someone else's upload.
    const key = `${PROFILE_FOLDERS[purpose]}/${userId}/${ctx.ids.next()}.webp`;
    await ctx.storage.put(key, out);
    // Swept after a day unless something uses it by then (see the storage-gc job).
    await ctx.sql`INSERT INTO storage_gc (key, queued_at) VALUES (${key}, now() + interval '1 day') ON CONFLICT DO NOTHING`;
    return key;
  } finally {
    await rm(tmp, { force: true });
  }
}

/**
 * Checks that an image key came from this person's own upload for this purpose.
 * `null` (removing the image) is always fine.
 */
export function assertOwnImage(key: string | null | undefined, purpose: ImagePurpose, userId: string) {
  if (key === undefined || key === null) return;
  const re = new RegExp(`^${PROFILE_FOLDERS[purpose]}/${userId}/\\d{1,20}\\.webp$`);
  if (!re.test(key)) throw badRequest('Upload the image first.');
}

/** Message attachments: stored unattached until a message claims them. */
export async function uploadAttachment(ctx: Ctx, userId: string, file: Readable, filename: string, mimetype: string, spoiler: boolean) {
  const wait = ctx.limiter.take(`upload:${userId}`, Limits.upload);
  if (wait) throw rateLimited(wait, 'You’re uploading a lot right now. Give it a minute.');
  const tmp = await spool(ctx, file, L.uploadMaxBytes);
  const id = ctx.ids.next();
  try {
    const { size } = await stat(tmp);
    if (size === 0) throw badRequest('That file is empty.');
    const display = filename.slice(0, 200) || 'file';
    let safe = safeFilename(display);
    let contentType = (mimetype || 'application/octet-stream').toLowerCase().slice(0, 100);
    let width: number | null = null;
    let height: number | null = null;
    let previewKey: string | null = null;
    let finalSize = size;
    const base = `attachments/${id.slice(-3)}/${id}`;

    if (contentType.startsWith('image/') && contentType !== 'image/svg+xml') {
      const processed = await processAttachmentImage(await readFile(tmp), contentType);
      if (processed) {
        width = processed.width;
        height = processed.height;
        const ext = processed.extension;
        safe = safe.replace(/\.[^.]+$/, '') + '.' + ext;
        contentType = ext === 'jpg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : contentType;
        if (processed.original) {
          await ctx.storage.put(`${base}/${safe}`, processed.original);
          finalSize = processed.original.length;
        } else {
          await ctx.storage.putFile(`${base}/${safe}`, tmp);
        }
        if (processed.preview) {
          previewKey = `${base}/preview.webp`;
          await ctx.storage.put(previewKey, processed.preview);
        }
      } else {
        contentType = 'application/octet-stream';
        await ctx.storage.putFile(`${base}/${safe}`, tmp);
      }
    } else {
      if (contentType === 'image/svg+xml' || contentType.includes('html')) contentType = 'application/octet-stream';
      await ctx.storage.putFile(`${base}/${safe}`, tmp);
    }
    const [row] = await ctx.sql<AttachmentRow[]>`
      INSERT INTO attachments (id, uploader_id, filename, content_type, size, width, height, storage_key, preview_key, spoiler)
      VALUES (${id}, ${userId}, ${display}, ${contentType}, ${finalSize}, ${width}, ${height}, ${`${base}/${safe}`}, ${previewKey}, ${spoiler})
      RETURNING *`;
    return toAttachment(ctx, row!);
  } finally {
    await rm(tmp, { force: true });
  }
}

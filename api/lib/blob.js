import { BlobNotFoundError, del, get, list, put } from '@vercel/blob';

export async function readJson(key, fallback = null) {
  try {
    const file = await get(key, { access: 'private' });
    if (!file) return fallback;
    const text = await new Response(file.stream).text();
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof BlobNotFoundError) return fallback;
    throw error;
  }
}

export async function writeJson(key, value) {
  return put(key, JSON.stringify(value), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json'
  });
}

export async function removeBlob(key) {
  try {
    await del(key);
  } catch (error) {
    if (!(error instanceof BlobNotFoundError)) throw error;
  }
}

export async function listKeys(prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    keys.push(...page.blobs.map((blob) => blob.pathname));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

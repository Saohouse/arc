import { prisma } from "./prisma";

const DAY = 24 * 60 * 60 * 1000;

/** Filename prefix for a board's uploads, so they can be found again for cleanup. */
export const boardImagePrefix = (boardId: string) => `board-${boardId}`;

type Stored = { url: string; uploadedAt: Date; remove: () => Promise<unknown> };

async function listStored(boardId: string): Promise<Stored[]> {
  const prefix = `${boardImagePrefix(boardId)}-`;
  const token = process.env.BLOB_READ_WRITE_TOKEN;

  if (process.env.VERCEL || token) {
    if (!token) return [];
    const { list, del } = await import("@vercel/blob");
    const { blobs } = await list({ prefix, token, limit: 1000 });
    return blobs.map((b) => ({ url: b.url, uploadedAt: new Date(b.uploadedAt), remove: () => del(b.url, { token }) }));
  }

  const { readdir, stat, unlink } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const dir = join(process.cwd(), "public", "uploads");
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.startsWith(prefix));
  return Promise.all(
    names.map(async (name) => ({
      url: `/uploads/${name}`,
      uploadedAt: (await stat(join(dir, name))).mtime,
      remove: () => unlink(join(dir, name)),
    }))
  );
}

/**
 * Delete a board's uploaded images that no card uses any more.
 *
 * `keep` is the set of URLs still on the board (empty when the board itself is
 * being deleted). Files newer than `minAgeMs` are left alone so an undo, or an
 * upload in another tab, can't end up pointing at a deleted file. A file that
 * was copied onto another board is kept as well.
 */
export async function cleanupBoardImages(boardId: string, keep: Set<string>, minAgeMs = DAY) {
  try {
    const cutoff = Date.now() - minAgeMs;
    const stale = (await listStored(boardId)).filter((f) => !keep.has(f.url) && f.uploadedAt.getTime() <= cutoff);
    for (const file of stale) {
      const elsewhere = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM "Board" WHERE "id" <> ${boardId} AND "data"::text LIKE ${`%${file.url}%`} LIMIT 1`;
      if (elsewhere.length === 0) await file.remove();
    }
  } catch (error) {
    console.error("Board image cleanup failed:", error);
  }
}

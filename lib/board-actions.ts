"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getCurrentUser } from "./auth";
import { buildBoardContext, getBoardAccess } from "./boards";
import { parseBoardDoc, parseBoardLook, type BoardEntity, type BoardLook, type EntityType } from "./board-types";
import { boardImagePrefix, cleanupBoardImages } from "./board-images";
import { saveImageUpload } from "./uploads";

async function requireBoard(id: string, { edit }: { edit: boolean }) {
  const user = await getCurrentUser();
  const access = await getBoardAccess(id, user);
  if (!user || !access) throw new Error("Board not found");
  if (edit && !access.canEdit) throw new Error("You can only view this board");
  return { user, ...access };
}

function newShareToken() {
  return crypto.randomBytes(18).toString("base64url");
}

export async function createBoard(title?: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Unauthorized");
  const board = await prisma.board.create({
    data: { ownerId: user.id, title: title?.trim().slice(0, 120) || "Untitled board" },
    select: { id: true },
  });
  revalidatePath("/boards");
  return board.id;
}

export type SaveResult =
  | { ok: true; updatedAt: string }
  | { ok: false; title: string; doc: ReturnType<typeof parseBoardDoc>; updatedAt: string };

/**
 * Save a board, but only on top of the version the editor started from.
 *
 * `base` is the updatedAt the editor last saw. If the stored board has moved on
 * since then (another tab, another member, or an editor that was showing an old
 * copy), nothing is written and the current board is returned instead, so an
 * out-of-date editor can never overwrite newer work.
 */
export async function saveBoard(id: string, update: { title?: string; doc?: unknown; base: string }): Promise<SaveResult> {
  const { board } = await requireBoard(id, { edit: true });
  const base = new Date(update.base);
  if (Number.isNaN(base.getTime())) throw new Error("Missing board version");

  const data: Prisma.BoardUpdateManyMutationInput = { updatedAt: new Date() };
  if (typeof update.title === "string") data.title = update.title.trim().slice(0, 120) || "Untitled board";
  if (update.doc !== undefined) {
    // The look is stored beside the cards but saved separately (setBoardLook), so carry it over.
    const look = parseBoardLook(board.data);
    data.data = { ...parseBoardDoc(update.doc), ...(look ? { look } : {}) } as unknown as Prisma.InputJsonValue;
  }

  const written = await prisma.board.updateMany({ where: { id, updatedAt: base }, data });
  const current = await prisma.board.findUniqueOrThrow({ where: { id }, select: { title: true, data: true, updatedAt: true } });
  if (written.count === 1) return { ok: true, updatedAt: current.updatedAt.toISOString() };
  return { ok: false, title: current.title, doc: parseBoardDoc(current.data), updatedAt: current.updatedAt.toISOString() };
}

export async function setBoardVisibility(id: string, visibility: "private" | "public") {
  const { board } = await requireBoard(id, { edit: true });
  const next = visibility === "public" ? "public" : "private";
  // Keep the token when going private, so turning sharing back on restores the
  // same link. resetShareLink() is how a link is killed for good.
  // updatedAt is the board's content version (see saveBoard). Sharing settings are not content, so
  // it is written back unchanged; otherwise the open editor's next save would be refused as out of date.
  const saved = await prisma.board.update({
    where: { id },
    data: { visibility: next, shareToken: board.shareToken ?? (next === "public" ? newShareToken() : null), updatedAt: board.updatedAt },
    select: { visibility: true, shareToken: true },
  });
  revalidatePath("/boards");
  return saved;
}

export async function resetShareLink(id: string) {
  const { board } = await requireBoard(id, { edit: true });
  return prisma.board.update({
    where: { id },
    data: { shareToken: newShareToken(), updatedAt: board.updatedAt },
    select: { visibility: true, shareToken: true },
  });
}

export async function deleteBoard(id: string) {
  const { board, user } = await requireBoard(id, { edit: true });
  if (board.storyId || board.ownerId !== user.id) throw new Error("Only standalone boards you own can be deleted");
  await prisma.board.delete({ where: { id } });
  await cleanupBoardImages(id, new Set(), 0);
  revalidatePath("/boards");
}

export async function uploadBoardImage(id: string, dataUrl: string) {
  await requireBoard(id, { edit: true });
  const url = await saveImageUpload(dataUrl, boardImagePrefix(id));
  if (!url) throw new Error("Upload failed");
  return url;
}

export async function getBoardContext(id: string) {
  const { board } = await requireBoard(id, { edit: false });
  return buildBoardContext(board);
}

/** Turn a brainstorm card into a real entry in the story's archive. */
export async function promoteCard(
  id: string,
  input: { type: EntityType; name: string; details?: string }
): Promise<BoardEntity> {
  const { board } = await requireBoard(id, { edit: true });
  if (!board.storyId) throw new Error("Only a story board can add to canon");
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error("A name is required");
  const details = input.details?.trim().slice(0, 5000) || null;
  const storyId = board.storyId;
  const summary = details ? (details.length > 140 ? `${details.slice(0, 139)}…` : details) : "";

  let created: { id: string };
  if (input.type === "character") {
    created = await prisma.character.create({ data: { name, bio: details, storyId }, select: { id: true } });
  } else if (input.type === "location") {
    created = await prisma.location.create({ data: { name, summary: details, storyId }, select: { id: true } });
  } else if (input.type === "world") {
    created = await prisma.world.create({ data: { name, summary: details, storyId }, select: { id: true } });
  } else if (input.type === "object") {
    created = await prisma.object.create({ data: { name, description: details, storyId }, select: { id: true } });
  } else {
    throw new Error("Unknown type");
  }

  revalidatePath("/archive", "layout");
  return { id: created.id, type: input.type, name, image: null, summary };
}

/** The board as it is saved right now. The canvas calls this when it opens, in case the page it was given is stale. */
export async function getBoardState(id: string) {
  const { board } = await requireBoard(id, { edit: false });
  return { title: board.title, doc: parseBoardDoc(board.data), updatedAt: board.updatedAt.toISOString() };
}

/**
 * Remember the skin and mode the owner is viewing the board in, so its public link looks the same
 * to visitors. Only the owner sets it (members of a story board may each use a different skin), and
 * it does not count as a content change.
 */
export async function setBoardLook(id: string, look: BoardLook) {
  const { board, user } = await requireBoard(id, { edit: true });
  if (board.ownerId !== user.id) return;
  const clean = parseBoardLook({ look });
  if (!clean) return;
  const data = { ...(board.data as object), look: clean } as unknown as Prisma.InputJsonValue;
  await prisma.board.updateMany({ where: { id, updatedAt: board.updatedAt }, data: { data, updatedAt: board.updatedAt } });
}

import { prisma } from "./prisma";
import { plainText } from "./export-context";
import { getAppUrl } from "./app-url";
import { entityKey, mentionRegex, parseBoardDoc, type BoardEntity, type Mentionable, type StoredNode } from "./board-types";

type BoardUser = { id: string };

export type BoardAccess = {
  board: NonNullable<Awaited<ReturnType<typeof loadBoard>>>;
  canEdit: boolean;
};

function loadBoard(id: string) {
  return prisma.board.findUnique({
    where: { id },
    include: { story: { select: { id: true, name: true } } },
  });
}

/**
 * Story boards: any member can view, everyone but "viewer" can edit.
 * Standalone boards: only the owner.
 */
export async function getBoardAccess(id: string, user: BoardUser | null): Promise<BoardAccess | null> {
  if (!user) return null;
  const board = await loadBoard(id);
  if (!board) return null;

  if (!board.storyId) {
    return board.ownerId === user.id ? { board, canEdit: true } : null;
  }

  const membership = await prisma.storyMember.findUnique({
    where: { storyId_userId: { storyId: board.storyId, userId: user.id } },
    select: { role: true },
  });
  if (!membership) return null;
  return { board, canEdit: membership.role !== "viewer" };
}

export async function getOrCreateStoryBoard(story: { id: string; name: string }, user: BoardUser) {
  return prisma.board.upsert({
    where: { storyId: story.id },
    update: {},
    create: { storyId: story.id, ownerId: user.id, title: `${story.name} board` },
    select: { id: true },
  });
}

function blurb(...values: (string | null | undefined)[]) {
  const text = values.map(plainText).filter(Boolean).join(" · ").replace(/\s+/g, " ");
  return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text;
}

/** Every canon entry in a story, in the light form the board needs. */
export async function getBoardEntities(storyId: string | null): Promise<BoardEntity[]> {
  if (!storyId) return [];
  const where = { storyId };
  const orderBy = { name: "asc" } as const;
  const [characters, locations, worlds, objects] = await Promise.all([
    prisma.character.findMany({ where, orderBy, select: { id: true, name: true, imageUrl: true, title: true, bio: true } }),
    prisma.location.findMany({ where, orderBy, select: { id: true, name: true, imageUrl: true, summary: true } }),
    prisma.world.findMany({ where, orderBy, select: { id: true, name: true, imageUrl: true, summary: true } }),
    prisma.object.findMany({ where, orderBy, select: { id: true, name: true, imageUrl: true, category: true, description: true } }),
  ]);
  return [
    ...characters.map((e) => ({ id: e.id, type: "character" as const, name: e.name, image: e.imageUrl, summary: blurb(e.title, e.bio) })),
    ...locations.map((e) => ({ id: e.id, type: "location" as const, name: e.name, image: e.imageUrl, summary: blurb(e.summary) })),
    ...worlds.map((e) => ({ id: e.id, type: "world" as const, name: e.name, image: e.imageUrl, summary: blurb(e.summary) })),
    ...objects.map((e) => ({ id: e.id, type: "object" as const, name: e.name, image: e.imageUrl, summary: blurb(e.category, e.description) })),
  ];
}

/** Only the entries that have a card on the board. Used for public pages, so the rest of the cast isn't sent. */
export function entitiesOnBoard(entities: BoardEntity[], data: unknown) {
  const used = new Set(
    parseBoardDoc(data)
      .nodes.filter((n) => n.type === "entity")
      .map((n) => entityKey(String(n.data.entityType), String(n.data.entityId)))
  );
  return entities.filter((e) => used.has(entityKey(e.type, e.id)));
}

// ---------- context ----------

function size(node: StoredNode) {
  return {
    w: node.style?.width ?? node.width ?? 220,
    h: node.style?.height ?? node.height ?? 80,
  };
}

function readingOrder(a: StoredNode, b: StoredNode) {
  const rowA = Math.round(a.position.y / 60);
  const rowB = Math.round(b.position.y / 60);
  return rowA !== rowB ? rowA - rowB : a.position.x - b.position.x;
}

function absoluteUrl(url: string) {
  return url.startsWith("/") ? `${getAppUrl()}${url}` : url;
}

function shortLabel(node: StoredNode) {
  const d = node.data as Record<string, string | undefined>;
  const raw =
    node.type === "note"
      ? d.text
      : node.type === "image"
        ? d.caption || "image"
        : node.type === "link"
          ? d.title || d.url
          : node.type === "entity"
            ? d.name
            : d.title || "frame";
  const first = (d.heading || raw || "").trim().split("\n")[0] || "(empty card)";
  return first.length > 70 ? `${first.slice(0, 67)}…` : first;
}

function cardLine(node: StoredNode) {
  const d = node.data as Record<string, string | undefined>;
  if (node.type === "entity") return d.name ? `- [${d.entityType}] @${d.name}` : null;
  const indent = (text: string) => text.trim().replace(/\n/g, "\n  ");
  const heading = d.heading?.trim();
  if (node.type === "note") {
    if (!d.text?.trim()) return heading ? `- ${heading}` : null;
    return heading ? `- ${heading}: ${indent(d.text)}` : `- ${indent(d.text)}`;
  }
  if (node.type === "image") {
    if (!d.url) return null;
    const label = [heading, d.caption?.trim() && indent(d.caption)].filter(Boolean).join(": ");
    return `- [Image] ${label ? `${label} — ` : ""}${absoluteUrl(d.url)}`;
  }
  if (node.type === "link") {
    if (!d.url) return null;
    const title = d.title?.trim() ? `${d.title.trim()} — ` : "";
    const note = d.note?.trim() ? `\n  ${indent(d.note)}` : "";
    return `- [Link] ${title}${d.url}${note}`;
  }
  return null;
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

async function canonFor(storyId: string, mentioned: Map<string, Mentionable>) {
  if (mentioned.size === 0) return [];
  const names = (type: Mentionable["type"]) =>
    [...mentioned.values()].filter((m) => m.type === type).map((m) => m.name);
  const where = (type: Mentionable["type"]) => ({ storyId, name: { in: names(type) } });

  const [characters, locations, worlds, objects] = await Promise.all([
    prisma.character.findMany({ where: where("character"), select: { name: true, title: true, bio: true, tags: true } }),
    prisma.location.findMany({ where: where("location"), select: { name: true, locationType: true, summary: true, overview: true } }),
    prisma.world.findMany({ where: where("world"), select: { name: true, summary: true, overview: true } }),
    prisma.object.findMany({ where: where("object"), select: { name: true, category: true, description: true } }),
  ]);

  const block = (heading: string, fields: [string, string | null | undefined][]) => {
    const lines = [`### ${heading}`];
    for (const [label, value] of fields) {
      const text = plainText(value);
      if (text) lines.push(`${label}: ${truncate(text, 900)}`);
    }
    return lines.join("\n");
  };

  return [
    ...characters.map((c) => block(`${c.name} (character)`, [["Title", c.title], ["Bio", c.bio], ["Tags", c.tags]])),
    ...locations.map((l) =>
      block(`${l.name} (location${l.locationType ? `, ${l.locationType}` : ""})`, [["Summary", l.summary], ["Overview", l.overview]])
    ),
    ...worlds.map((w) => block(`${w.name} (world)`, [["Summary", w.summary], ["Overview", w.overview]])),
    ...objects.map((o) => block(`${o.name} (object)`, [["Category", o.category], ["Description", o.description]])),
  ];
}

/**
 * Plain-text version of a board for pasting into, or fetching from, an AI
 * assistant. Built fresh on every request so it always matches the board.
 */
export async function buildBoardContext(board: {
  title: string;
  data: unknown;
  updatedAt: Date;
  storyId: string | null;
  story?: { name: string } | null;
}) {
  const doc = parseBoardDoc(board.data);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const frames = doc.nodes.filter((n) => n.type === "frame").sort(readingOrder);
  const cards = doc.nodes.filter((n) => n.type !== "frame").sort(readingOrder);

  // Each card belongs to the smallest frame its centre sits in.
  const groups = new Map<string | null, StoredNode[]>();
  for (const card of cards) {
    const { w, h } = size(card);
    const cx = card.position.x + w / 2;
    const cy = card.position.y + h / 2;
    let owner: StoredNode | null = null;
    for (const frame of frames) {
      const f = size(frame);
      const inside =
        cx >= frame.position.x && cx <= frame.position.x + f.w && cy >= frame.position.y && cy <= frame.position.y + f.h;
      if (inside && (!owner || f.w * f.h < size(owner).w * size(owner).h)) owner = frame;
    }
    const key = owner?.id ?? null;
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }

  const entities = await getBoardEntities(board.storyId);
  const mentionables: Mentionable[] = entities;
  const pattern = mentionRegex(mentionables.map((m) => m.name));
  const lookup = new Map(mentionables.map((m) => [m.name.toLowerCase(), m]));
  const byKey = new Map(entities.map((e) => [entityKey(e.type, e.id), e]));
  const mentioned = new Map<string, Mentionable>();

  // Canon cards: use the entry's current name, and drop cards whose entry was deleted.
  for (const card of cards) {
    if (card.type !== "entity") continue;
    const live = byKey.get(entityKey(String(card.data.entityType), String(card.data.entityId)));
    if (live) {
      card.data.name = live.name;
      mentioned.set(`${live.type}:${live.name}`, live);
    }
  }

  if (pattern) {
    for (const card of cards) {
      if (card.type === "entity") continue;
      const d = card.data as Record<string, string | undefined>;
      for (const text of [d.text, d.caption, d.note, d.title]) {
        for (const match of (text ?? "").matchAll(pattern)) {
          const hit = lookup.get(match[1].toLowerCase());
          if (hit) mentioned.set(`${hit.type}:${hit.name}`, hit);
        }
      }
    }
  }

  const story = board.story?.name;
  const lines: string[] = [
    `# ${board.title}`,
    `Brainstorm board from ARC${story ? ` for the story "${story}"` : ""}. Last updated ${board.updatedAt.toISOString().slice(0, 10)}.`,
    "",
    "How to read this: it is a loose brain dump, not settled canon. Each \"- \" line is one card on the board. " +
      "Cards under a heading were grouped together in that frame. \"Connections\" lists arrows drawn between cards." +
      (mentioned.size ? " Names written as @Name refer to entries in the story's canon, summarised under \"Referenced canon\"." : ""),
  ];

  if (cards.length === 0 && frames.length === 0) {
    lines.push("", "This board is empty.");
    return lines.join("\n");
  }

  const section = (heading: string, items: StoredNode[]) => {
    const body = items.map(cardLine).filter(Boolean);
    lines.push("", `## ${heading}`, ...(body.length ? body : ["(no cards)"]) as string[]);
  };

  for (const frame of frames) {
    const title = (frame.data.title as string | undefined)?.trim() || "Untitled group";
    section(title, groups.get(frame.id) ?? []);
  }
  const loose = groups.get(null) ?? [];
  if (loose.length) section(frames.length ? "Ungrouped" : "Cards", loose);

  const connections = doc.edges
    .map((e) => {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) return null;
      return `- "${shortLabel(a)}" → "${shortLabel(b)}"${e.label ? ` (${e.label})` : ""}`;
    })
    .filter(Boolean) as string[];
  if (connections.length) lines.push("", "## Connections", ...connections);

  if (board.storyId) {
    const canon = await canonFor(board.storyId, mentioned);
    if (canon.length) lines.push("", "## Referenced canon", "", canon.join("\n\n"));
  }

  return lines.join("\n");
}

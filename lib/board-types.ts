// Shared between the canvas (client) and the context builder (server).

export type BoardNodeKind = "note" | "image" | "link" | "frame" | "entity";

export type StoredNode = {
  id: string;
  type: BoardNodeKind;
  position: { x: number; y: number };
  data: Record<string, unknown>;
  width?: number;
  height?: number;
  style?: { width?: number; height?: number };
};

export type StoredEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
};

export type BoardDoc = { nodes: StoredNode[]; edges: StoredEdge[] };

export type EntityType = "character" | "location" | "world" | "object";
export type Mentionable = { name: string; type: EntityType };

/** A canon entry from the story's archive, as shown on a board. */
export type BoardEntity = {
  id: string;
  type: EntityType;
  name: string;
  image: string | null;
  summary: string;
};

export const ENTITY_TYPES: EntityType[] = ["character", "location", "world", "object"];
export const ENTITY_ICON: Record<EntityType, string> = { character: "👤", location: "📍", world: "🌍", object: "🔮" };
export const ENTITY_PATH: Record<EntityType, string> = {
  character: "characters",
  location: "locations",
  world: "worlds",
  object: "objects",
};
export const entityKey = (type: string, id: string) => `${type}:${id}`;

export const BOARD_COLORS: Record<string, { bg: string; border: string; frame: string }> = {
  yellow: { bg: "#fef9c3", border: "#eab308", frame: "rgba(250, 204, 21, 0.14)" },
  pink: { bg: "#fce7f3", border: "#ec4899", frame: "rgba(236, 72, 153, 0.12)" },
  blue: { bg: "#dbeafe", border: "#3b82f6", frame: "rgba(59, 130, 246, 0.12)" },
  green: { bg: "#dcfce7", border: "#22c55e", frame: "rgba(34, 197, 94, 0.12)" },
  purple: { bg: "#ede9fe", border: "#8b5cf6", frame: "rgba(139, 92, 246, 0.12)" },
  white: { bg: "#ffffff", border: "#94a3b8", frame: "rgba(148, 163, 184, 0.14)" },
};

/** Fonts offered for card text. The CSS variables are defined in app/layout.tsx. */
export const BOARD_FONTS: Record<string, { label: string; family: string }> = {
  grotesk: { label: "Grotesk", family: "var(--font-body), sans-serif" },
  chakra: { label: "Chakra", family: "var(--font-display), sans-serif" },
  cyber: { label: "Cyber", family: "var(--font-cyber), sans-serif" },
  wide: { label: "Wide", family: "var(--font-wide), sans-serif" },
  pixel: { label: "Pixel", family: "var(--font-pixel), monospace" },
  terminal: { label: "Terminal", family: "var(--font-terminal), monospace" },
  mono: { label: "Mono", family: "var(--font-code), monospace" },
  marker: { label: "Marker", family: "var(--font-marker), cursive" },
};

/** Text sizes in px, for cards and for group titles. */
export const BOARD_SIZES = ["s", "m", "l", "xl", "xxl"] as const;
export type BoardSize = (typeof BOARD_SIZES)[number];
export const CARD_FONT_SIZE: Record<BoardSize, number> = { s: 13, m: 16, l: 20, xl: 28, xxl: 40 };
export const FRAME_FONT_SIZE: Record<BoardSize, number> = { s: 14, m: 18, l: 26, xl: 38, xxl: 56 };

/** Inline text style for a card or group title from its saved font and size. */
export const BOARD_ALIGNS = ["left", "center", "right"] as const;
export type BoardAlign = (typeof BOARD_ALIGNS)[number];
export const boardAlign = (value?: string): BoardAlign => ((BOARD_ALIGNS as readonly string[]).includes(value ?? "") ? (value as BoardAlign) : "left");

export function boardTextStyle(data: { font?: string; size?: string; align?: string }, sizes: Record<BoardSize, number>) {
  const size = (BOARD_SIZES as readonly string[]).includes(data.size ?? "") ? (data.size as BoardSize) : "s";
  return {
    fontFamily: BOARD_FONTS[data.font ?? ""]?.family,
    fontSize: sizes[size],
    lineHeight: size === "s" ? 1.4 : 1.2,
    textAlign: boardAlign(data.align),
  };
}

/** The skin and mode a board's owner last viewed it in. Public links are shown the same way. */
export type BoardLook = { skin: string; mode: "light" | "dark" };
export const BOARD_SKINS = ["simple", "retro", "neon", "ghost"];

export function parseBoardLook(data: unknown): BoardLook | null {
  const look = (data as { look?: { skin?: unknown; mode?: unknown } } | null)?.look;
  if (!look || typeof look.skin !== "string" || !BOARD_SKINS.includes(look.skin)) return null;
  return { skin: look.skin, mode: look.mode === "dark" ? "dark" : "light" };
}

const KINDS = new Set<BoardNodeKind>(["note", "image", "link", "frame", "entity"]);

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Validate untrusted JSON into a BoardDoc, dropping anything malformed. */
export function parseBoardDoc(value: unknown): BoardDoc {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const nodes: StoredNode[] = [];
  const ids = new Set<string>();

  for (const item of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const id = str(n.id);
    const type = str(n.type) as BoardNodeKind | undefined;
    const pos = (n.position ?? {}) as Record<string, unknown>;
    const x = num(pos.x);
    const y = num(pos.y);
    if (!id || !type || !KINDS.has(type) || x === undefined || y === undefined || ids.has(id)) continue;
    ids.add(id);

    const data: Record<string, unknown> = {};
    const d = (n.data && typeof n.data === "object" ? n.data : {}) as Record<string, unknown>;
    for (const key of ["text", "color", "url", "caption", "title", "note", "entityType", "entityId", "name", "font", "size", "heading", "headH", "align", "banner", "rotate", "angle"]) {
      const v = str(d[key]);
      if (v !== undefined) data[key] = v.slice(0, 20000);
    }

    const style = (n.style ?? {}) as Record<string, unknown>;
    const sw = num(style.width);
    const sh = num(style.height);

    nodes.push({
      id,
      type,
      position: { x, y },
      data,
      width: num(n.width),
      height: num(n.height),
      style: sw !== undefined || sh !== undefined ? { width: sw, height: sh } : undefined,
    });
  }

  const edges: StoredEdge[] = [];
  for (const item of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const id = str(e.id);
    const source = str(e.source);
    const target = str(e.target);
    if (!id || !source || !target || !ids.has(source) || !ids.has(target)) continue;
    edges.push({
      id,
      source,
      target,
      sourceHandle: str(e.sourceHandle) ?? null,
      targetHandle: str(e.targetHandle) ?? null,
      label: str(e.label)?.slice(0, 200) || undefined,
    });
  }

  return { nodes, edges };
}

/** Matches "@Name" for any of the given names, longest names first. */
export function mentionRegex(names: string[]): RegExp | null {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return null;
  const escaped = sorted.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`@(${escaped.join("|")})(?![\\p{L}\\p{N}])`, "giu");
}

// Pure layout helpers for the board canvas (no React, no server imports).

export const GRID = 20;
export const CARD_WIDTH = 220;

export const snap = (value: number, on = true) => (on ? Math.round(value / GRID) * GRID : value);

export type PasteSection = { title: string | null; cards: string[] };

const BULLET = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;

function clean(text: string) {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

/**
 * Split pasted text (typically a ChatGPT reply) into sections of cards:
 * headings become groups, bullets and paragraphs become cards, and nested
 * bullets stay inside their parent card. Returns null when the text is really
 * just one thought, so it can stay a single card.
 */
export function parsePaste(text: string): PasteSection[] | null {
  const sections: PasteSection[] = [{ title: null, cards: [] }];
  const current = () => sections[sections.length - 1];
  let paragraph: string[] = [];
  let inBullet = false;

  const endParagraph = () => {
    if (paragraph.length) current().cards.push(clean(paragraph.join("\n")));
    paragraph = [];
  };

  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      endParagraph();
      inBullet = false;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    const heading = trimmed.match(/^#{1,6}\s+(.+)$/) ?? trimmed.match(/^\*\*([^*]+)\*\*:?$/);
    if (heading) {
      endParagraph();
      inBullet = false;
      sections.push({ title: clean(heading[1]).replace(/:$/, ""), cards: [] });
      continue;
    }

    const bullet = line.match(BULLET);
    if (bullet) {
      endParagraph();
      const cards = current().cards;
      if (bullet[1].length >= 2 && inBullet && cards.length) {
        cards[cards.length - 1] += `\n• ${clean(bullet[3])}`;
      } else {
        cards.push(clean(bullet[3]));
        inBullet = true;
      }
      continue;
    }

    const cards = current().cards;
    if (inBullet && /^\s{2,}/.test(line) && cards.length) {
      cards[cards.length - 1] += `\n${clean(trimmed)}`;
    } else {
      inBullet = false;
      paragraph.push(trimmed);
    }
  }
  endParagraph();

  const useful = sections.filter((s) => s.title || s.cards.length);
  const total = useful.reduce((n, s) => n + s.cards.length, 0);
  const hasHeading = useful.some((s) => s.title);
  if (total <= 1 && !hasHeading) return null;
  return useful.map((s) => ({ ...s, cards: s.cards.filter(Boolean) }));
}

/** Rough rendered height of a text card, for laying cards out before the browser has measured them. */
export function estimateCardHeight(text: string) {
  const lines = text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 30)), 0);
  return Math.max(48, 20 + lines * 18);
}

export type Box = { id: string; x: number; y: number; w: number; h: number };

/**
 * Arrange boxes in tidy rows, in reading order, starting at `origin`.
 *
 * Each box keeps its own width, so one wide image no longer spreads every column out. A row is
 * filled left to right and wraps when the next box would pass `maxWidth` (or after `cols` boxes,
 * when a fixed column count is asked for). Without either, the rows aim for a roughly square block.
 */
export function gridLayout(
  boxes: Box[],
  origin: { x: number; y: number },
  opts: { cols?: number; gap?: number; snapToGrid?: boolean; maxWidth?: number } = {}
) {
  const gap = opts.gap ?? GRID;
  const on = opts.snapToGrid;
  const positions = new Map<string, { x: number; y: number }>();
  if (boxes.length === 0) return { positions, width: 0, height: 0 };

  // Reading order: top to bottom by rows, left to right within a row. Two boxes share a row when
  // they overlap vertically by at least half of the shorter one.
  const byTop = [...boxes].sort((a, b) => a.y - b.y);
  const bands: Box[][] = [];
  for (const box of byTop) {
    const band = bands[bands.length - 1];
    const top = band ? Math.min(...band.map((b) => b.y)) : 0;
    const bottom = band ? Math.max(...band.map((b) => b.y + b.h)) : 0;
    const overlap = band ? Math.min(bottom, box.y + box.h) - Math.max(top, box.y) : 0;
    if (band && overlap >= Math.min(box.h, ...band.map((b) => b.h)) / 2) band.push(box);
    else bands.push([box]);
  }
  const sorted = bands.flatMap((band) => band.sort((a, b) => a.x - b.x));

  const widest = Math.max(...sorted.map((b) => b.w));
  const area = sorted.reduce((sum, b) => sum + (b.w + gap) * (b.h + gap), 0);
  const limit = Math.max(widest, opts.maxWidth ?? (opts.cols ? Infinity : Math.sqrt(area) * 1.3));

  const x0 = snap(origin.x, on);
  const y0 = snap(origin.y, on);
  let x = 0;
  let y = 0;
  let inRow = 0;
  let rowHeight = 0;
  let width = 0;
  for (const box of sorted) {
    const full = opts.cols ? inRow >= opts.cols : x + box.w > limit;
    if (inRow > 0 && full) {
      y += snap(rowHeight + gap, on);
      if (on) y = Math.ceil(y / GRID) * GRID;
      x = 0;
      inRow = 0;
      rowHeight = 0;
    }
    positions.set(box.id, { x: x0 + x, y: y0 + y });
    width = Math.max(width, x + box.w);
    rowHeight = Math.max(rowHeight, box.h);
    x += on ? Math.ceil((box.w + gap) / GRID) * GRID : box.w + gap;
    inRow += 1;
  }

  return { positions, width, height: y + rowHeight };
}

export type Guides = { x?: number; y?: number };

/**
 * Smart guides: nudge a dragged box so its edges or centre line up with a
 * nearby box, and say where the guide lines should be drawn.
 */
export function alignToNeighbours(
  position: { x: number; y: number },
  size: { w: number; h: number },
  others: Box[],
  threshold: number
): { position: { x: number; y: number }; guides: Guides } {
  // [offset on the dragged box, offset on the other box] as fractions of width/height:
  // edge to edge (same side and opposite side), and centre to centre.
  const pairs: [number, number][] = [[0, 0], [0, 1], [1, 0], [1, 1], [0.5, 0.5]];
  let bestX: { delta: number; line: number } | null = null;
  let bestY: { delta: number; line: number } | null = null;

  for (const other of others) {
    for (const [mine, theirs] of pairs) {
      const lineX = other.x + other.w * theirs;
      const dx = lineX - (position.x + size.w * mine);
      if (Math.abs(dx) <= threshold && (!bestX || Math.abs(dx) < Math.abs(bestX.delta))) bestX = { delta: dx, line: lineX };

      const lineY = other.y + other.h * theirs;
      const dy = lineY - (position.y + size.h * mine);
      if (Math.abs(dy) <= threshold && (!bestY || Math.abs(dy) < Math.abs(bestY.delta))) bestY = { delta: dy, line: lineY };
    }
  }

  return {
    position: { x: position.x + (bestX?.delta ?? 0), y: position.y + (bestY?.delta ?? 0) },
    guides: { x: bestX?.line, y: bestY?.line },
  };
}

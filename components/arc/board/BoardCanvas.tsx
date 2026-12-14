"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import ReactFlow, {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  NodeResizer,
  Panel,
  Position,
  ReactFlowProvider,
  SelectionMode,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeDragHandler,
  type NodeProps,
} from "reactflow";
import "reactflow/dist/style.css";
import {
  AArrowDown,
  AArrowUp,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Check,
  Copy,
  CopyPlus,
  ExternalLink,
  Frame as FrameIcon,
  Globe,
  Grid3x3,
  Group,
  Heading,
  Layers,
  LayoutGrid,
  Library,
  Lock,
  RotateCw,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
  X,
} from "lucide-react";
import {
  BOARD_ALIGNS,
  BOARD_COLORS,
  BOARD_FONTS,
  boardAlign,
  BOARD_SIZES,
  CARD_FONT_SIZE,
  FRAME_FONT_SIZE,
  boardTextStyle,
  ENTITY_ICON,
  ENTITY_PATH,
  ENTITY_TYPES,
  entityKey,
  mentionRegex,
  parseBoardDoc,
  type BoardDoc,
  type BoardEntity,
  type BoardNodeKind,
  type EntityType,
  type Mentionable,
  type StoredEdge,
  type StoredNode,
} from "@/lib/board-types";
import { useAppearance } from "@/components/arc/ThemeToggle";
import { CARD_WIDTH, GRID, alignToNeighbours, estimateCardHeight, gridLayout, parsePaste, snap, type Box, type Guides } from "@/lib/board-layout";
import {
  getBoardContext,
  getBoardState,
  promoteCard,
  resetShareLink,
  setBoardLook,
  saveBoard,
  setBoardVisibility,
  uploadBoardImage,
} from "@/lib/board-actions";

// ---------------------------------------------------------------------------
// Shared state for node components

type Ctx = {
  readOnly: boolean;
  isPublic: boolean;
  entities: Map<string, BoardEntity>;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  headingEditId: string | null;
  setHeadingEditId: (id: string | null) => void;
  /** True while a handle is being dragged, so the many in-between states are not each saved or added to undo. */
  setInteracting: (on: boolean) => void;
  /** A group reports the height of its title area, so its cards can make room when the title grows. */
  frameTitleResized: (id: string, height: number) => void;
  updateData: (id: string, patch: Record<string, unknown>) => void;
  addConnectedNote: (fromId: string) => void;
  mentionables: Mentionable[];
  mentionPattern: RegExp | null;
};

const BoardContext = createContext<Ctx | null>(null);
const useBoard = () => useContext(BoardContext)!;

const NOTE_WIDTH = CARD_WIDTH;
const CLIP_TYPE = "application/x-arc-board";
const ENTITY_DRAG_TYPE = "application/x-arc-entity";
const EDGE_DEFAULTS = {
  markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: "#67e8f9" },
  style: { stroke: "var(--board-edge)", strokeWidth: 1.5 },
};

const MENTION_ICON: Record<Mentionable["type"], string> = {
  character: "👤",
  location: "📍",
  world: "🌍",
  object: "🔮",
};

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

// ---------------------------------------------------------------------------
// Node pieces

function Handles() {
  const cls = "board-handle";
  return (
    <>
      <Handle type="source" id="top" position={Position.Top} className={cls} />
      <Handle type="source" id="right" position={Position.Right} className={cls} />
      <Handle type="source" id="bottom" position={Position.Bottom} className={cls} />
      <Handle type="source" id="left" position={Position.Left} className={cls} />
    </>
  );
}

function MentionText({ text }: { text: string }) {
  const { mentionPattern } = useBoard();
  if (!mentionPattern) return <>{text}</>;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(mentionPattern)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <span key={start} className="rounded bg-black/10 px-1 font-medium">
        {match[0]}
      </span>
    );
    last = start + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Auto-growing textarea with @mention suggestions. */
function CardTextarea({
  value,
  onChange,
  onDone,
  onTab,
  placeholder,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
  onTab?: () => void;
  placeholder?: string;
  className?: string;
}) {
  const { mentionables } = useBoard();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  const suggestions = useMemo(() => {
    if (query === null || mentionables.length === 0) return [];
    const q = query.toLowerCase();
    return mentionables
      .filter((m) => m.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, 6);
  }, [query, mentionables]);

  const detect = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart);
    const match = before.match(/(?:^|\s)@([^@\n]{0,30})$/);
    setQuery(match ? match[1] : null);
    setActive(0);
  };

  const pick = (m: Mentionable) => {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = el.value.slice(0, caret).replace(/@([^@\n]{0,30})$/, `@${m.name} `);
    const next = before + el.value.slice(caret);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => el.setSelectionRange(before.length, before.length));
  };

  return (
    <div className="relative" data-menu>
      <textarea
        ref={ref}
        value={value}
        placeholder={placeholder}
        rows={1}
        className={`nodrag nowheel nopan block w-full resize-none bg-transparent outline-none placeholder:text-black/35 ${className}`}
        style={{ textAlign: "inherit" }}
        onChange={(e) => {
          onChange(e.target.value);
          detect(e.target);
        }}
        onBlur={onDone}
        onKeyDown={(e) => {
          if (suggestions.length) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => (i + 1) % suggestions.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              pick(suggestions[active]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setQuery(null);
              return;
            }
          }
          if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
            e.preventDefault();
            onDone();
          } else if (e.key === "Tab" && onTab) {
            e.preventDefault();
            onTab();
          }
          e.stopPropagation();
        }}
      />
      {suggestions.length > 0 && (
        <div className="nodrag absolute left-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm text-slate-800 shadow-lg">
          {suggestions.map((m, i) => (
            <button
              key={`${m.type}-${m.name}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                pick(m);
              }}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left ${i === active ? "bg-slate-100" : ""}`}
            >
              <span>{MENTION_ICON[m.type]}</span>
              <span className="truncate">{m.name}</span>
              <span className="ml-auto text-xs text-slate-400">{m.type}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Optional decorative title above a card's content. How it looks is decided by
 * the active skin (see "card headings" in globals.css), not by the card's font.
 */
function CardHeading({ id, heading, align, flush = false }: { id: string; heading?: string; align?: string; flush?: boolean }) {
  const ctx = useBoard();
  if (heading === undefined) return null;
  const editing = ctx.headingEditId === id;
  return (
    <div
      className={`arc-card-heading ${flush ? "arc-card-heading--flush" : ""}`}
      data-align={boardAlign(align)}
      onDoubleClick={(e) => {
        if (ctx.readOnly) return;
        e.stopPropagation();
        ctx.setHeadingEditId(id);
      }}
    >
      <span className="arc-card-heading-deco" aria-hidden />
      {editing ? (
        <input
          autoFocus
          value={heading}
          placeholder="Title"
          className="nodrag arc-card-heading-text min-w-0 flex-1 bg-transparent outline-none"
          onChange={(e) => ctx.updateData(id, { heading: e.target.value })}
          onBlur={() => ctx.setHeadingEditId(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") ctx.setHeadingEditId(null);
            e.stopPropagation();
          }}
        />
      ) : (
        <span className="arc-card-heading-text">{heading || "Title"}</span>
      )}
    </div>
  );
}

/**
 * Rotation, the way design tools do it: with a card selected, move the pointer just outside any of
 * its corners. The cursor turns into a rotate arrow, and dragging turns the card. It clicks into
 * place at each quarter turn, Shift steps in 15° increments, and a double-click sets it straight.
 */
function RotateKnob({ id, angle }: { id: string; angle: number }) {
  const ctx = useBoard();
  const rig = useRef<HTMLDivElement>(null);
  const start = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const box = rig.current?.parentElement?.getBoundingClientRect();
    if (!box) return;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const bearing = (x: number, y: number) => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
    const from = bearing(e.clientX, e.clientY);
    ctx.setInteracting(true);
    const move = (ev: PointerEvent) => {
      let deg = angle + bearing(ev.clientX, ev.clientY) - from;
      deg = ((deg % 360) + 360) % 360;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      else if (Math.abs(deg - Math.round(deg / 90) * 90) < 4) deg = Math.round(deg / 90) * 90;
      deg = Math.round(deg) % 360;
      ctx.updateData(id, { angle: deg ? String(deg) : undefined });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      ctx.setInteracting(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  return (
    <div ref={rig} className="pointer-events-none absolute inset-0 z-10" style={{ transform: `rotate(${angle}deg)` }}>
      {(["tl", "tr", "bl", "br"] as const).map((corner) => (
        <div
          key={corner}
          className={`arc-rotate-zone arc-rotate-zone-${corner} nodrag nopan`}
          onPointerDown={start}
          onDoubleClick={(e) => {
            e.stopPropagation();
            ctx.updateData(id, { angle: undefined });
          }}
        />
      ))}
    </div>
  );
}

function NoteNode({ id, data, selected }: NodeProps<{ text?: string; color?: string; font?: string; size?: string; heading?: string; align?: string; angle?: string }>) {
  const ctx = useBoard();
  const editing = ctx.editingId === id;
  const color = BOARD_COLORS[data.color ?? "yellow"] ?? BOARD_COLORS.yellow;
  const angle = Number(data.angle) || 0;
  return (
    <div className="relative" style={{ width: NOTE_WIDTH }}>
      <Handles />
      {selected && !ctx.readOnly && <RotateKnob id={id} angle={angle} />}
      <div
      className="arc-card group rounded-md px-3 py-2.5 text-[13px] leading-snug text-slate-800 shadow-sm transition-shadow hover:shadow-md"
      style={{
        width: NOTE_WIDTH,
        minHeight: 48,
        background: color.bg,
        ...boardTextStyle(data, CARD_FONT_SIZE),
        outline: selected || editing ? `2px solid ${color.border}` : "none",
        transform: angle ? `rotate(${angle}deg)` : undefined,
      }}
      onDoubleClick={(e) => {
        if (ctx.readOnly) return;
        e.stopPropagation();
        ctx.setEditingId(id);
      }}
    >
      <CardHeading id={id} heading={data.heading} align={data.align} />
      {editing ? (
        <CardTextarea
          value={data.text ?? ""}
          placeholder="Type an idea… (@ to mention)"
          onChange={(text) => ctx.updateData(id, { text })}
          onDone={() => ctx.setEditingId(null)}
          onTab={() => ctx.addConnectedNote(id)}
        />
      ) : (
        <div className="whitespace-pre-wrap break-words">
          {data.text ? <MentionText text={data.text} /> : <span className="text-black/35">Empty card</span>}
        </div>
      )}
      </div>
    </div>
  );
}

function ImageNode({ id, data, selected }: NodeProps<{ url?: string; caption?: string; font?: string; size?: string; heading?: string; align?: string; rotate?: string; angle?: string }>) {
  const ctx = useBoard();
  const editing = ctx.editingId === id;
  const angle = Number(data.angle) || 0;
  return (
    <div className="relative h-full w-full">
      <NodeResizer isVisible={selected && !ctx.readOnly} keepAspectRatio minWidth={80} minHeight={60} />
      <Handles />
      {selected && !ctx.readOnly && <RotateKnob id={id} angle={angle} />}
      <div
      className="arc-card flex h-full w-full flex-col overflow-hidden rounded-md bg-white shadow-sm"
      style={{ outline: selected ? "2px solid #3b82f6" : "none", transform: angle ? `rotate(${angle}deg)` : undefined }}
      onDoubleClick={(e) => {
        if (ctx.readOnly) return;
        e.stopPropagation();
        ctx.setEditingId(id);
      }}
    >
      <CardHeading id={id} heading={data.heading} align={data.align} flush />
      {data.rotate === "90" || data.rotate === "270" ? (
        // Turned on its side: the picture is sized to the box's height and width swapped, then rotated into place.
        <div className="relative min-h-0 w-full flex-1 overflow-hidden" style={{ containerType: "size" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={data.url}
            alt={data.caption ?? ""}
            draggable={false}
            className="absolute left-1/2 top-1/2 max-w-none object-cover"
            style={{ width: "100cqh", height: "100cqw", transform: `translate(-50%, -50%) rotate(${data.rotate}deg)` }}
          />
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={data.url}
          alt={data.caption ?? ""}
          className="min-h-0 w-full flex-1 object-cover"
          style={data.rotate === "180" ? { transform: "rotate(180deg)" } : undefined}
          draggable={false}
        />
      )}
      {(editing || data.caption) && (
        <div className="px-2 py-1.5 text-slate-600" style={{ ...boardTextStyle(data, CARD_FONT_SIZE), fontSize: boardTextStyle(data, CARD_FONT_SIZE).fontSize - 1 }}>
          {editing ? (
            <CardTextarea
              value={data.caption ?? ""}
              placeholder="Caption"
              onChange={(caption) => ctx.updateData(id, { caption })}
              onDone={() => ctx.setEditingId(null)}
            />
          ) : (
            <MentionText text={data.caption ?? ""} />
          )}
        </div>
      )}
      </div>
    </div>
  );
}

function LinkNode({ id, data, selected }: NodeProps<{ url?: string; title?: string; note?: string; font?: string; size?: string; align?: string }>) {
  const ctx = useBoard();
  const editing = ctx.editingId === id;
  let host = data.url ?? "";
  try {
    host = new URL(data.url ?? "").hostname.replace(/^www\./, "");
  } catch {}
  return (
    <div
      className="arc-card rounded-md border border-slate-200 bg-white px-3 py-2.5 text-[13px] text-slate-800 shadow-sm"
      style={{ width: NOTE_WIDTH + 40, outline: selected ? "2px solid #3b82f6" : "none", ...boardTextStyle(data, CARD_FONT_SIZE) }}
      onDoubleClick={(e) => {
        if (ctx.readOnly) return;
        e.stopPropagation();
        ctx.setEditingId(id);
      }}
    >
      <Handles />
      <div className="mb-1 flex items-center gap-1.5 text-xs text-slate-500">
        <Globe className="h-3 w-3" />
        <span className="truncate">{host}</span>
        <a
          href={data.url}
          target="_blank"
          rel="noopener noreferrer"
          className="nodrag ml-auto rounded p-0.5 hover:bg-slate-100"
          title="Open link"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
      {editing ? (
        <CardTextarea
          value={data.note ?? ""}
          placeholder="Why is this here?"
          onChange={(note) => ctx.updateData(id, { note })}
          onDone={() => ctx.setEditingId(null)}
        />
      ) : (
        <>
          <div className="break-all font-medium text-slate-800">{data.title || data.url}</div>
          {data.note && (
            <div className="mt-1 whitespace-pre-wrap text-slate-600">
              <MentionText text={data.note} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function FrameNode({ id, data, selected }: NodeProps<{ title?: string; color?: string; font?: string; size?: string; align?: string; banner?: string }>) {
  const ctx = useBoard();
  const editing = ctx.editingId === id;
  const color = BOARD_COLORS[data.color ?? "white"] ?? BOARD_COLORS.white;
  const titleRef = useRef<HTMLDivElement>(null);
  const { frameTitleResized } = ctx;
  const floating = !!data.banner;
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    // A header band floats above the group, so inside the group only a small top margin is needed.
    const report = () => frameTitleResized(id, floating ? FRAME_HEADER_INSET : el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [id, frameTitleResized, floating]);
  return (
    <div
      className="h-full w-full rounded-xl border-2 border-dashed"
      style={{ background: color.frame, borderColor: selected ? color.border : `${color.border}66` }}
    >
      <NodeResizer isVisible={selected && !ctx.readOnly} minWidth={200} minHeight={140} />
      <div
        ref={titleRef}
        // With the header option on, the skin draws this as a decorative band across the top of the group
        // (see "group headers" in globals.css).
        className={data.banner ? "arc-group-header text-foreground" : "px-3 pt-2 font-semibold text-foreground/90"}
        data-align={boardAlign(data.align)}
        style={boardTextStyle(data, FRAME_FONT_SIZE)}
        onDoubleClick={(e) => {
          if (ctx.readOnly) return;
          e.stopPropagation();
          ctx.setEditingId(id);
        }}
      >
        {editing ? (
          <input
            autoFocus
            value={data.title ?? ""}
            placeholder="Group name"
            className="nodrag min-w-0 flex-1 bg-transparent outline-none"
            style={{ textAlign: boardAlign(data.align), width: data.banner ? undefined : "100%" }}
            onChange={(e) => ctx.updateData(id, { title: e.target.value })}
            onBlur={() => ctx.setEditingId(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") ctx.setEditingId(null);
              e.stopPropagation();
            }}
          />
        ) : (
          <span className="arc-group-header-text">{data.title || <span className="text-muted-foreground">Untitled group</span>}</span>
        )}
      </div>
    </div>
  );
}

/** A card that stands for a canon entry. It always shows the entry's current name, image and summary. */
function EntityNode({ data, selected }: NodeProps<{ entityType?: string; entityId?: string; name?: string }>) {
  const ctx = useBoard();
  const type = (ENTITY_TYPES.includes(data.entityType as EntityType) ? data.entityType : "character") as EntityType;
  const live = ctx.entities.get(entityKey(type, data.entityId ?? ""));
  return (
    <div
      className="arc-card overflow-hidden rounded-md border border-slate-200 bg-white text-[13px] text-slate-800 shadow-sm"
      style={{ width: NOTE_WIDTH, outline: selected ? "2px solid #3b82f6" : "none" }}
    >
      <Handles />
      <div className="flex items-center gap-2.5 p-2.5">
        {live?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={live.image} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" draggable={false} />
        ) : (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-slate-100 text-lg">{ENTITY_ICON[type]}</div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-slate-800">{live?.name ?? data.name ?? "Unknown"}</div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400">
            {type}
            {!live && !ctx.isPublic ? " · not in archive" : ""}
          </div>
        </div>
        {live && !ctx.isPublic && (
          <Link
            href={`/archive/${ENTITY_PATH[type]}/${live.id}`}
            className="nodrag rounded p-0.5 text-slate-400 hover:bg-slate-100"
            title="Open in archive"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
      {live?.summary && <div className="line-clamp-3 border-t border-slate-200 px-2.5 py-2 text-xs text-slate-600">{live.summary}</div>}
    </div>
  );
}

const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight };

const nodeTypes = { note: NoteNode, image: ImageNode, link: LinkNode, frame: FrameNode, entity: EntityNode };

type Cloneable = Pick<Node, "id" | "position" | "data"> & { type?: string; style?: Node["style"] };

/** The searchable / copyable text of a card. */
function textOf(node: Cloneable, entities: Map<string, BoardEntity>) {
  const d = node.data as Record<string, string | undefined>;
  if (node.type === "entity") return entities.get(entityKey(d.entityType ?? "", d.entityId ?? ""))?.name ?? d.name ?? "";
  return [d.heading, d.text, d.title, d.caption, d.note, d.url].filter(Boolean).join("\n");
}

function sizeOf(node: Node) {
  return {
    w: (node.style?.width as number | undefined) ?? node.width ?? NOTE_WIDTH,
    h: (node.style?.height as number | undefined) ?? node.height ?? 60,
  };
}

/** True when a card's centre sits inside the frame. */
function isInside(frame: Node, node: Node) {
  const f = sizeOf(frame);
  const n = sizeOf(node);
  const cx = node.position.x + n.w / 2;
  const cy = node.position.y + n.h / 2;
  return cx >= frame.position.x && cx <= frame.position.x + f.w && cy >= frame.position.y && cy <= frame.position.y + f.h;
}

/** True when the whole of `node` sits within the frame. Used for groups inside groups. */
function isFullyInside(frame: Node, node: Node) {
  const f = sizeOf(frame);
  const n = sizeOf(node);
  return (
    node.position.x >= frame.position.x &&
    node.position.y >= frame.position.y &&
    node.position.x + n.w <= frame.position.x + f.w &&
    node.position.y + n.h <= frame.position.y + f.h
  );
}

/** The group a card sits in: the smallest group whose area contains the card's centre, if any. */
function homeOf(node: Node, all: Node[]) {
  let home: Node | null = null;
  for (const frame of all) {
    if (frame.type !== "frame" || frame.id === node.id || !isInside(frame, node)) continue;
    if (!home || sizeOf(frame).w * sizeOf(frame).h < sizeOf(home).w * sizeOf(home).h) home = frame;
  }
  return home;
}

/**
 * What a group carries with it. A card belongs to exactly one group, its home, so a group that is
 * dragged or dropped across another group's cards does not pick them up. A group inside a group
 * belongs to the outer one only when it sits entirely inside it, and brings its own cards along.
 */
function belongsTo(frame: Node, node: Node, all: Node[]) {
  if (node.id === frame.id) return false;
  if (node.type === "frame") return isFullyInside(frame, node);
  const home = homeOf(node, all);
  return !!home && (home.id === frame.id || isFullyInside(frame, home));
}

/** The given nodes plus, for every group among them, everything that group contains. */
function withGroupContents(picked: Node[], all: Node[]) {
  const ids = new Set(picked.map((n) => n.id));
  for (const frame of picked.filter((n) => n.type === "frame")) {
    for (const n of all) if (belongsTo(frame, n, all)) ids.add(n.id);
  }
  return all.filter((n) => ids.has(n.id));
}

/** Space left above the first row of cards when a group's title floats above it as a header band. */
const FRAME_HEADER_INSET = 12;

/** Height of a group's title area at the default size on one line. Cards are assumed to start below this. */
const FRAME_TITLE_HEIGHT = 28;

/** Everything that should move when a group gets taller: whatever sits below it and lines up with it. */
function belowFrame(all: Node[], frame: Node) {
  const moved = new Set<string>();
  const bottom = frame.position.y + sizeOf(frame).h;
  for (const other of all) {
    if (other.id === frame.id || belongsTo(frame, other, all)) continue;
    const overlapsX = other.position.x < frame.position.x + sizeOf(frame).w && frame.position.x < other.position.x + sizeOf(other).w;
    if (other.position.y < bottom - 1 || !overlapsX) continue;
    moved.add(other.id);
    if (other.type === "frame") for (const inner of all) if (belongsTo(other, inner, all)) moved.add(inner.id);
  }
  return moved;
}

/**
 * Reflow: when cards change height (bigger text, a new title, more typing),
 * work out how far everything underneath should move so the spacing is kept.
 *
 * A card pushes the cards below it in the same group (or, outside any group,
 * the ungrouped cards below it) that overlap it horizontally. Its group grows
 * by the same amount, and whatever sits below that group moves down with it.
 * Shrinking pulls things back up the same way.
 */
function reflowAfterResize(all: Node[], resized: { node: Node; delta: number }[]) {
  const shift = new Map<string, number>();
  const grow = new Map<string, number>();
  const homes = new Map(all.map((n) => [n.id, n.type === "frame" ? null : homeOf(n, all)]));
  const overlapsX = (a: Node, b: Node) => a.position.x < b.position.x + sizeOf(b).w && b.position.x < a.position.x + sizeOf(a).w;

  for (const { node, delta } of resized) {
    const moved = new Set<string>();
    const home = homes.get(node.id) ?? null;
    const bottom = node.position.y + (node.height ?? 0);
    for (const other of all) {
      if (other.id === node.id || other.type === "frame" || (homes.get(other.id) ?? null) !== home) continue;
      if (other.position.y >= bottom - 1 && overlapsX(other, node)) moved.add(other.id);
    }
    if (home) {
      grow.set(home.id, (grow.get(home.id) ?? 0) + delta);
      const homeBottom = home.position.y + sizeOf(home).h;
      for (const other of all) {
        if (other.id === home.id || homes.get(other.id) === home) continue;
        if (other.position.y < homeBottom - 1 || !overlapsX(other, home)) continue;
        moved.add(other.id);
        if (other.type === "frame") for (const inner of all) if (belongsTo(other, inner, all)) moved.add(inner.id);
      }
    }
    for (const id of moved) shift.set(id, (shift.get(id) ?? 0) + delta);
  }
  return { shift, grow };
}

// How cards settle when dragged, remembered per browser:
//   guides = line up with nearby cards (default), grid = snap to a fixed grid, off = free.
export type SnapMode = "guides" | "grid" | "off";
const SNAP_KEY = "arc-board-snap";
const snapListeners = new Set<() => void>();
function useSnapMode(): [SnapMode, (mode: SnapMode) => void] {
  const mode = useSyncExternalStore(
    (listener) => {
      snapListeners.add(listener);
      return () => {
        snapListeners.delete(listener);
      };
    },
    () => {
      const saved = window.localStorage.getItem(SNAP_KEY);
      return saved === "grid" || saved === "off" ? saved : "guides";
    },
    () => "guides" as SnapMode
  );
  const set = useCallback((next: SnapMode) => {
    window.localStorage.setItem(SNAP_KEY, next);
    snapListeners.forEach((listener) => listener());
  }, []);
  return [mode, set];
}

/** An on/off board preference remembered per browser. */
const flagListeners = new Set<() => void>();
function useStoredFlag(key: string, fallback: boolean): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (listener) => {
      flagListeners.add(listener);
      return () => {
        flagListeners.delete(listener);
      };
    },
    () => {
      const saved = window.localStorage.getItem(key);
      return saved === null ? fallback : saved === "1";
    },
    () => fallback
  );
  const set = useCallback(
    (next: boolean) => {
      window.localStorage.setItem(key, next ? "1" : "0");
      flagListeners.forEach((listener) => listener());
    },
    [key]
  );
  return [on, set];
}

/** The alignment lines drawn while a dragged card lines up with another. */
function GuideLines({ guides }: { guides: Guides }) {
  const { x, y, zoom } = useViewport();
  return (
    <>
      {guides.x !== undefined && <div className="arc-guide" style={{ left: guides.x * zoom + x, top: 0, bottom: 0, width: 1 }} />}
      {guides.y !== undefined && <div className="arc-guide" style={{ top: guides.y * zoom + y, left: 0, right: 0, height: 1 }} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// (De)serialisation

function hydrate(doc: BoardDoc): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: n.data,
      style: n.style,
      width: n.width,
      height: n.height,
      zIndex: n.type === "frame" ? -1 : undefined,
    })),
    edges: doc.edges.map((e) => ({ ...e, ...EDGE_DEFAULTS })),
  };
}

function serialize(nodes: Node[], edges: Edge[], { sizes = true } = {}): BoardDoc {
  const r = (v: number | null | undefined) => (sizes && typeof v === "number" ? Math.round(v) : undefined);
  return {
    nodes: nodes.map(
      (n): StoredNode => ({
        id: n.id,
        type: n.type as BoardNodeKind,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        data: n.data,
        width: r(n.width),
        height: r(n.height),
        style:
          typeof n.style?.width === "number"
            ? { width: Math.round(n.style.width as number), height: Math.round(n.style.height as number) }
            : undefined,
      })
    ),
    edges: edges.map(
      (e): StoredEdge => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        label: typeof e.label === "string" && e.label ? e.label : undefined,
      })
    ),
  };
}

/** Shrink pasted/dropped images so uploads stay small. */
async function compressImage(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** True on touch-first devices, where one-finger drag should pan. */
function useCoarsePointer() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(pointer: coarse)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false
  );
}

/** Image addresses in copied HTML, when the HTML is nothing but images (how most apps copy several at once). */
function imageSourcesInHtml(html: string): string[] {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (doc.body.textContent?.trim()) return [];
  const sources = [...doc.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "").filter(Boolean);
  return [...new Set(sources)];
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = src;
  });
}

/**
 * Turn copied image addresses into something the board can keep: the image
 * itself when the browser is allowed to read it, otherwise the address when it
 * at least displays. Images private to the app they were copied from fail.
 */
async function resolveImageSources(sources: string[]) {
  const images: (Blob | string)[] = [];
  let failed = 0;
  for (const src of sources) {
    try {
      const blob = await (await fetch(src)).blob();
      if (!blob.type.startsWith("image/")) throw new Error("not an image");
      images.push(blob);
    } catch {
      try {
        if (!/^https:\/\//.test(src)) throw new Error("unreadable");
        await loadImage(src);
        images.push(src);
      } catch {
        failed += 1;
      }
    }
  }
  return { images, failed };
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Copy text that is still being fetched, in a way Safari also allows. */
async function copyAsync(getText: () => Promise<string>) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = getText().then((t) => new Blob([t], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
  } else {
    await navigator.clipboard.writeText(await getText());
  }
}

// ---------------------------------------------------------------------------
// Canvas

export type BoardCanvasProps = {
  boardId: string;
  title: string;
  doc: BoardDoc;
  mode: "edit" | "view" | "public";
  storyName?: string | null;
  visibility?: "private" | "public";
  shareToken?: string | null;
  /** True for the board's owner. Their skin and mode are remembered so the public link looks the same. */
  isOwner?: boolean;
  /** The skin and mode currently remembered for the board, as "skin:mode". */
  look?: string | null;
  /** Canon entries of the board's story. For public boards, only the ones that have a card. */
  entities?: BoardEntity[];
};

export function BoardCanvas(props: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

type SaveState = "saved" | "saving" | "error";

function Canvas({ boardId, title: initialTitle, doc, mode, storyName, visibility: initialVisibility, shareToken: initialToken, entities = [], isOwner = false, look = null }: BoardCanvasProps) {
  const readOnly = mode !== "edit";
  const [entityList, setEntityList] = useState(entities);
  const entityMap = useMemo(() => new Map(entityList.map((e) => [entityKey(e.type, e.id), e])), [entityList]);
  // Public pages get no @mention list: only entries that already have a card are sent to them.
  const mentionables: Mentionable[] = useMemo(() => (mode === "public" ? [] : entityList), [mode, entityList]);
  // Remember how the owner is viewing the board; the public link is shown in the same skin and mode.
  const appearance = useAppearance();
  const sentLook = useRef(look);
  useEffect(() => {
    if (mode !== "edit" || !isOwner || sentLook.current === appearance) return;
    sentLook.current = appearance;
    const [skin, shade] = appearance.split(":");
    setBoardLook(boardId, { skin, mode: shade === "dark" ? "dark" : "light" }).catch(() => {
      sentLook.current = null;
    });
  }, [appearance, boardId, isOwner, mode]);

  const [snapMode, setSnapMode] = useSnapMode();
  const grid = snapMode === "grid";
  const [snapOpen, setSnapOpen] = useState(false);
  // "Groups grow to fit": pasting or dropping onto a group puts the card inside it and resizes the group.
  const [autoFit, setAutoFit] = useStoredFlag("arc-board-autofit", true);
  const [guides, setGuides] = useState<Guides>({});
  const initial = useMemo(() => hydrate(doc), [doc]);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);
  const [title, setTitle] = useState(initialTitle);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [headingEditId, setHeadingEditId] = useState<string | null>(null);
  const [interacting, setInteracting] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const { screenToFlowPosition, getViewport, setCenter, getZoom } = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);

  const coarse = useCoarsePointer();

  const mentionPattern = useMemo(() => mentionRegex(mentionables.map((m) => m.name)), [mentionables]);

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((m) => (m === message ? null : m)), 2500);
  }, []);

  // ---------- autosave + undo ----------
  const lastSaved = useRef(JSON.stringify({ title: initialTitle, doc: serialize(initial.nodes, initial.edges) }));
  const pending = useRef<string | null>(null);
  const saving = useRef<Promise<unknown> | null>(null);
  const history = useRef<{ past: string[]; future: string[]; current: string }>({
    past: [],
    future: [],
    current: JSON.stringify(serialize(initial.nodes, initial.edges, { sizes: false })),
  });
  const restoring = useRef(false);

  // The version (updatedAt) of the saved board that this editor's state is based on. Every save names
  // it, and the server refuses the save if the board has moved on.
  const version = useRef<string | null>(null);
  const titleHeights = useRef(new Map<string, number>());
  // Nothing is saved until the editor has confirmed it is showing the latest saved board.
  const [ready, setReady] = useState(false);

  /** Replace everything in the editor with a copy of the board from the server. */
  const adopt = useCallback(
    (fresh: { title: string; doc: BoardDoc; updatedAt: string }) => {
      const latest = hydrate(fresh.doc);
      version.current = fresh.updatedAt;
      const snapshot = JSON.stringify({ title: fresh.title, doc: serialize(latest.nodes, latest.edges) });
      if (snapshot !== lastSaved.current) {
        lastSaved.current = snapshot;
        history.current = { past: [], future: [], current: JSON.stringify(serialize(latest.nodes, latest.edges, { sizes: false })) };
        titleHeights.current.clear();
        setEditingId(null);
        setNodes(latest.nodes);
        setEdges(latest.edges);
        setTitle(fresh.title);
      }
      pending.current = null;
      setSaveState("saved");
    },
    [setNodes, setEdges]
  );

  // The page can hand this component an out-of-date copy of the board: the browser's back/forward
  // cache, the router cache, or a hot reload in development all reuse the copy from when the page
  // first loaded. Saving from that copy would wipe out whatever was added since. So on opening,
  // always fetch the saved board, show it if it differs, and only then allow saving.
  useEffect(() => {
    if (mode === "public") return;
    let cancelled = false;
    let timer = 0;
    const load = () => {
      getBoardState(boardId)
        .then((fresh) => {
          if (cancelled) return;
          adopt(fresh);
          setReady(true);
        })
        .catch(() => {
          if (!cancelled) timer = window.setTimeout(load, 3000);
        });
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [boardId, mode, adopt]);

  const retrySave = useRef<() => void>(() => {});
  const flush = useCallback(async () => {
    if (saving.current) await saving.current;
    const snapshot = pending.current;
    if (!snapshot || snapshot === lastSaved.current) {
      // Nothing left to write (the queued state is what was just saved), so make sure the label says so.
      pending.current = null;
      setSaveState("saved");
      return;
    }
    pending.current = null;
    setSaveState("saving");
    const { title: t, doc: d } = JSON.parse(snapshot);
    const before = JSON.parse(lastSaved.current);
    saving.current = saveBoard(boardId, { title: t !== before.title ? t : undefined, doc: d, base: version.current ?? "" })
      .then((result) => {
        if (!result.ok) {
          // The saved board is newer than what this editor started from. Nothing was written; show the newer board.
          adopt(result);
          flash("This board was changed somewhere else, so the latest version was loaded.");
          return;
        }
        version.current = result.updatedAt;
        lastSaved.current = snapshot;
        if (pending.current === snapshot) pending.current = null;
        setSaveState(pending.current ? "saving" : "saved");
      })
      .catch(() => {
        pending.current = pending.current ?? snapshot;
        setSaveState("error");
        window.setTimeout(() => retrySave.current(), 4000);
      })
      .finally(() => {
        saving.current = null;
      });
    await saving.current;
  }, [boardId, adopt, flash]);
  useEffect(() => {
    retrySave.current = flush;
  }, [flush]);

  useEffect(() => {
    if (readOnly || !ready || interacting) return;
    if (nodes.some((n) => n.dragging || n.resizing)) return;
    const d = serialize(nodes, edges);
    const docJson = JSON.stringify(serialize(nodes, edges, { sizes: false }));
    const snapshot = JSON.stringify({ title, doc: d });

    // Undo history (structural changes only, not measured sizes settling).
    const h = history.current;
    if (docJson !== h.current) {
      if (restoring.current) restoring.current = false;
      else {
        h.past.push(h.current);
        if (h.past.length > 100) h.past.shift();
        h.future = [];
      }
      h.current = docJson;
    }

    // Already saved and nothing queued: done. If something is queued, fall through so flush() can settle the label.
    if (snapshot === lastSaved.current && !pending.current) return;
    pending.current = snapshot;
    const timer = window.setTimeout(flush, 700);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, title, readOnly, ready, interacting, flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current && pending.current !== lastSaved.current) {
        flush();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      flush();
    };
  }, [flush]);

  const restore = useCallback(
    (json: string) => {
      const next = hydrate(JSON.parse(json));
      titleHeights.current.clear(); // undo brings back old positions; re-read title heights from the restored groups
      restoring.current = true;
      history.current.current = json;
      setEditingId(null);
      setNodes(next.nodes);
      setEdges(next.edges);
    },
    [setNodes, setEdges]
  );

  const undo = useCallback(() => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(h.current);
    restore(prev);
  }, [restore]);

  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(h.current);
    restore(next);
  }, [restore]);

  // ---------- node helpers ----------
  const updateData = useCallback(
    (id: string, patch: Record<string, unknown>) =>
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n))),
    [setNodes]
  );

  const viewCenter = useCallback(() => {
    if (mouse.current) return screenToFlowPosition(mouse.current);
    const rect = wrapper.current?.getBoundingClientRect();
    if (!rect) {
      const v = getViewport();
      return { x: -v.x, y: -v.y };
    }
    return screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }, [screenToFlowPosition, getViewport]);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  useEffect(() => {
    nodesRef.current = nodes;
    edgesRef.current = edges;
  }, [nodes, edges]);

  const lastTextStyle = useRef<{ font?: string; size?: string; align?: string }>({});
  /** A new group looks like the groups already on the board: same colour, title font, size, alignment and header band. */
  const groupStyle = useCallback(() => {
    const model = [...nodesRef.current].reverse().find((n) => n.type === "frame");
    if (!model) return {};
    const style: Record<string, string> = {};
    for (const key of ["color", "font", "size", "align", "banner"]) {
      if (typeof model.data[key] === "string" && model.data[key]) style[key] = model.data[key];
    }
    return style;
  }, []);
  const addNode = useCallback(
    (type: BoardNodeKind, rawData: Record<string, unknown>, at?: { x: number; y: number }, opts: { edit?: boolean; style?: Node["style"] } = {}) => {
      const data =
        type === "note" ? { ...lastTextStyle.current, ...rawData } : type === "frame" ? { ...rawData, ...groupStyle() } : rawData;
      const p = at ?? viewCenter();
      const id = uid();
      const offset = type === "frame" ? { x: 200, y: 140 } : { x: NOTE_WIDTH / 2, y: 24 };
      setNodes((ns) => [
        ...ns.map((n) => (n.selected ? { ...n, selected: false } : n)),
        {
          id,
          type,
          position: { x: snap(p.x - offset.x, grid), y: snap(p.y - offset.y, grid) },
          data,
          style: opts.style,
          zIndex: type === "frame" ? -1 : undefined,
          selected: !opts.edit,
        },
      ]);
      if (opts.edit) setEditingId(id);
      return id;
    },
    [setNodes, viewCenter, grid, groupStyle]
  );


  // Smart guides: while one card is dragged, pull it into line with nearby cards and show where it lined up.
  const onNodesChangeGuided = useCallback(
    (changes: NodeChange[]) => {
      const change = changes.length === 1 ? changes[0] : null;
      let next: Guides = {};
      if (snapMode === "guides" && change?.type === "position" && change.dragging && change.position) {
        const all = nodesRef.current;
        const dragged = all.find((n) => n.id === change.id);
        if (dragged && dragged.type !== "frame") {
          const others: Box[] = all
            .filter((n) => n.id !== dragged.id)
            .map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, ...sizeOf(n) }));
          const aligned = alignToNeighbours(change.position, sizeOf(dragged), others, 6 / getZoom());
          change.position = aligned.position;
          next = aligned.guides;
        }
      }
      setGuides((current) => (current.x === next.x && current.y === next.y ? current : next));

      // Cards whose height just changed on its own (not by dragging a resize handle) push or pull what is below them.
      const resized: { node: Node; delta: number }[] = [];
      if (!readOnly) {
        for (const c of changes) {
          if (c.type !== "dimensions" || !c.dimensions || c.resizing) continue;
          const node = nodesRef.current.find((n) => n.id === c.id);
          if (!node || node.type === "frame" || !node.height) continue;
          const delta = c.dimensions.height - node.height;
          if (delta !== 0) resized.push({ node, delta });
        }
      }

      onNodesChange(changes);

      if (resized.length) {
        const { shift, grow } = reflowAfterResize(nodesRef.current, resized);
        if (shift.size || grow.size) {
          setNodes((ns) =>
            ns.map((n) => {
              const dy = shift.get(n.id);
              const dh = grow.get(n.id);
              if (!dy && !dh) return n;
              return {
                ...n,
                position: dy ? { x: n.position.x, y: n.position.y + dy } : n.position,
                style: dh ? { ...n.style, height: Math.max(140, sizeOf(n).h + dh) } : n.style,
              };
            })
          );
        }
      }
    },
    [snapMode, onNodesChange, getZoom, readOnly, setNodes]
  );

  // A group's title got taller or shorter (bigger text, or it wrapped onto another line): move the
  // group's cards by the same amount so the title never sits on top of them, and grow the group to fit.
  const frameTitleResized = useCallback(
    (id: string, measured: number) => {
      if (readOnly || !measured) return;
      const all = nodesRef.current;
      const frame = all.find((n) => n.id === id);
      if (!frame) return;
      const height = Math.round(measured);
      const before = titleHeights.current.get(id) ?? (parseFloat(frame.data.headH) || FRAME_TITLE_HEIGHT);
      titleHeights.current.set(id, height);
      const delta = height - before;
      if (delta === 0) return;
      const moved = belowFrame(all, frame);
      for (const n of all) if (belongsTo(frame, n, all)) moved.add(n.id);
      setNodes((ns) =>
        ns.map((n) => {
          if (n.id === id) {
            return { ...n, data: { ...n.data, headH: String(height) }, style: { ...n.style, height: Math.max(140, sizeOf(n).h + delta) } };
          }
          return moved.has(n.id) ? { ...n, position: { x: n.position.x, y: n.position.y + delta } } : n;
        })
      );
    },
    [readOnly, setNodes]
  );

  /** Add copies of cards (and the arrows between them), selected, at positions chosen by `place`. */
  const insertClones = useCallback(
    (source: Cloneable[], sourceEdges: Pick<Edge, "source" | "target" | "sourceHandle" | "targetHandle" | "label">[], place: (node: Cloneable) => { x: number; y: number }) => {
      const ids = new Map<string, string>();
      const clones: Node[] = source.map((n) => {
        const id = uid();
        ids.set(n.id, id);
        const at = place(n);
        return {
          id,
          type: n.type,
          position: { x: snap(at.x, grid), y: snap(at.y, grid) },
          data: { ...n.data },
          style: n.style ? { ...n.style } : undefined,
          zIndex: n.type === "frame" ? -1 : undefined,
          selected: true,
        };
      });
      const edgeClones: Edge[] = sourceEdges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e) => ({
          id: `e-${uid()}`,
          source: ids.get(e.source)!,
          target: ids.get(e.target)!,
          sourceHandle: e.sourceHandle,
          targetHandle: e.targetHandle,
          label: e.label,
          ...EDGE_DEFAULTS,
        }));
      setNodes((ns) => [...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), ...clones]);
      setEdges((es) => [...es, ...edgeClones]);
      return clones.length;
    },
    [setNodes, setEdges, grid]
  );

  const duplicateSelected = useCallback(() => {
    const picked = nodesRef.current.filter((n) => n.selected);
    if (picked.length === 0) return;
    const selected = withGroupContents(picked, nodesRef.current);
    const step = grid ? GRID * 2 : 30;
    if (picked.some((n) => n.type === "frame")) {
      // Put the copy to the right, in the first spot where it touches nothing else on the board.
      // (Dropping it onto a neighbouring group is what used to tangle the two together.)
      const gap = Math.max(step, 60);
      const left = Math.min(...selected.map((n) => n.position.x));
      const right = Math.max(...selected.map((n) => n.position.x + sizeOf(n).w));
      const top = Math.min(...selected.map((n) => n.position.y)) - 70; // room for a header band above the group
      const bottom = Math.max(...selected.map((n) => n.position.y + sizeOf(n).h));
      const width = right - left;
      const copied = new Set(selected.map((n) => n.id));
      const obstacles = nodesRef.current
        .filter((n) => !copied.has(n.id))
        .map((n) => ({ left: n.position.x, right: n.position.x + sizeOf(n).w, top: n.position.y - (n.type === "frame" ? 70 : 0), bottom: n.position.y + sizeOf(n).h }))
        .filter((o) => o.top < bottom && o.bottom > top)
        .sort((a, b) => a.left - b.left);
      let x = right + gap;
      for (const o of obstacles) {
        if (o.right + gap <= x) continue; // entirely to the left of the candidate spot
        if (o.left >= x + width + gap) break; // the gap before this one is wide enough
        x = o.right + gap;
      }
      const shift = x - left;
      insertClones(selected, edgesRef.current, (n) => ({ x: n.position.x + shift, y: n.position.y }));
    } else {
      insertClones(selected, edgesRef.current, (n) => ({ x: n.position.x + step, y: n.position.y + step }));
    }
  }, [insertClones, grid]);

  const addConnectedNote = useCallback(
    (fromId: string) => {
      const ns = nodesRef.current;
      const from = ns.find((n) => n.id === fromId);
      if (!from) return;
      {
        const x = from.position.x + (from.width ?? NOTE_WIDTH) + 80;
        let y = from.position.y;
        const overlaps = (yy: number) =>
          ns.some(
            (n) =>
              n.type !== "frame" &&
              Math.abs(n.position.x - x) < NOTE_WIDTH &&
              yy < n.position.y + (n.height ?? 60) + 16 &&
              yy + 60 > n.position.y
          );
        while (overlaps(y)) y += 40;
        const id = uid();
        const { color = "yellow", font, size, align } = from.data as { color?: string; font?: string; size?: string; align?: string };
        setNodes((current) => [
          ...current.map((n) => (n.selected ? { ...n, selected: false } : n)),
          { id, type: "note", position: { x, y }, data: { text: "", color, font, size, align } },
        ]);
        setEdges((es) => [
          ...es,
          { id: `e-${uid()}`, source: fromId, target: id, sourceHandle: "right", targetHandle: "left", ...EDGE_DEFAULTS },
        ]);
        setEditingId(id);
      }
    },
    [setNodes, setEdges]
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      setEdges((es) => addEdge({ ...c, id: `e-${uid()}`, ...EDGE_DEFAULTS }, es));
    },
    [setEdges]
  );

  // Dragging a frame carries the cards inside it.
  const frameDrag = useRef<{ start: { x: number; y: number }; members: Map<string, { x: number; y: number }> } | null>(null);
  const onNodeDragStart: NodeDragHandler = useCallback(
    (_e, node) => {
      if (node.type !== "frame") return;
      const members = new Map<string, { x: number; y: number }>();
      for (const n of nodes) {
        if (n.selected) continue;
        if (belongsTo(node, n, nodes)) members.set(n.id, { ...n.position });
      }
      frameDrag.current = { start: { ...node.position }, members };
    },
    [nodes]
  );
  const onNodeDrag: NodeDragHandler = useCallback(
    (_e, node) => {
      const drag = frameDrag.current;
      if (!drag || node.type !== "frame" || drag.members.size === 0) return;
      const dx = node.position.x - drag.start.x;
      const dy = node.position.y - drag.start.y;
      setNodes((ns) =>
        ns.map((n) => {
          const p = drag.members.get(n.id);
          return p ? { ...n, position: { x: p.x + dx, y: p.y + dy } } : n;
        })
      );
    },
    [setNodes]
  );
  const onNodeDragStop: NodeDragHandler = useCallback(
    (_e, node) => {
      frameDrag.current = null;
      if (!autoFit || node.type === "frame") return;
      // With "groups grow to fit" on, a card left hanging over its group's edge stretches the group to hold it.
      const all = nodesRef.current.map((n) => (n.id === node.id ? { ...n, position: node.position } : n));
      const card = all.find((n) => n.id === node.id);
      const home = card && homeOf(card, all);
      if (!card || !home) return;
      const c = sizeOf(card);
      const f = sizeOf(home);
      const top = home.data.banner ? FRAME_HEADER_INSET : (parseFloat(home.data.headH) || FRAME_TITLE_HEIGHT);
      const left = Math.min(home.position.x, card.position.x - GRID);
      const up = Math.min(home.position.y, card.position.y - top);
      const right = Math.max(home.position.x + f.w, card.position.x + c.w + GRID);
      const bottom = Math.max(home.position.y + f.h, card.position.y + c.h + GRID);
      if (left === home.position.x && up === home.position.y && right === home.position.x + f.w && bottom === home.position.y + f.h) return;
      setNodes((ns) =>
        ns.map((n) => (n.id === home.id ? { ...n, position: { x: left, y: up }, style: { ...n.style, width: right - left, height: bottom - up } } : n))
      );
    },
    [autoFit, setNodes]
  );

  // ---------- images ----------
  /** The group under a point on the board (the smallest one, if groups are nested). */
  const groupAt = useCallback((point: { x: number; y: number }) => {
    let hit: Node | null = null;
    for (const frame of nodesRef.current) {
      if (frame.type !== "frame") continue;
      const f = sizeOf(frame);
      const inside = point.x >= frame.position.x && point.x <= frame.position.x + f.w && point.y >= frame.position.y && point.y <= frame.position.y + f.h;
      if (inside && (!hit || f.w * f.h < sizeOf(hit).w * sizeOf(hit).h)) hit = frame;
    }
    return hit?.id ?? null;
  }, []);

  /**
   * Find room for a new card of the given size inside a group: straight after the group's last card,
   * or on a new row when that would poke out of the side. The group grows to hold it, and anything
   * below the group moves down by the same amount. Returns the card's top-left corner.
   */
  const placeInGroup = useCallback(
    (frameId: string, w: number, h: number) => {
      const all = nodesRef.current;
      const frame = all.find((n) => n.id === frameId);
      if (!frame) return null;
      const f = sizeOf(frame);
      const top = frame.data.banner ? FRAME_HEADER_INSET + 8 : (parseFloat(frame.data.headH) || FRAME_TITLE_HEIGHT) + 8;
      const members = all
        .filter((n) => n.type !== "frame" && belongsTo(frame, n, all))
        .map((n) => ({ x: n.position.x, y: n.position.y, ...sizeOf(n) }));
      let x = frame.position.x + GRID;
      let y = frame.position.y + top;
      if (members.length) {
        const last = [...members].sort((a, b) => Math.round(a.y / 60) - Math.round(b.y / 60) || a.x - b.x)[members.length - 1];
        x = last.x + last.w + GRID;
        y = last.y;
        if (x + w > frame.position.x + f.w - GRID) {
          x = frame.position.x + GRID;
          y = Math.max(...members.map((m) => m.y + m.h)) + GRID;
        }
      }
      const width = Math.max(f.w, x + w + GRID - frame.position.x);
      const height = Math.max(f.h, y + h + GRID - frame.position.y);
      const grew = height - f.h;
      if (width !== f.w || grew) {
        const pushed = grew ? belowFrame(all, frame) : new Set<string>();
        setNodes((ns) =>
          ns.map((n) => {
            if (n.id === frameId) return { ...n, style: { ...n.style, width, height } };
            return pushed.has(n.id) ? { ...n, position: { x: n.position.x, y: n.position.y + grew } } : n;
          })
        );
      }
      return { x, y };
    },
    [setNodes]
  );

  const addImages = useCallback(
    // Each item is an image to upload, or the address of one that can only be linked to.
    async (files: (Blob | string)[], at?: { x: number; y: number }) => {
      if (readOnly || files.length === 0) return;
      const base = at ?? viewCenter();
      const group = autoFit ? groupAt(base) : null;
      setNotice(files.length > 1 ? `Uploading ${files.length} images…` : "Uploading image…");
      for (const [i, file] of files.entries()) {
        try {
          const dataUrl = typeof file === "string" ? null : await compressImage(file);
          const img = await loadImage(dataUrl ?? (file as string));
          const url = dataUrl ? await uploadBoardImage(boardId, dataUrl) : (file as string);
          const width = 260;
          const height = Math.round((img.height / img.width) * width);
          const slot = group ? placeInGroup(group, width, height) : null;
          if (slot) {
            addNode("image", { url }, { x: slot.x + NOTE_WIDTH / 2, y: slot.y + 24 }, { style: { width, height } });
            continue;
          }
          // addNode offsets by half a card width; correct so the image is centred on `base`.
          addNode("image", { url }, { x: base.x + (i % 4) * (width + GRID) + NOTE_WIDTH / 2 - width / 2, y: base.y + Math.floor(i / 4) * 220 + 24 - height / 2 }, { style: { width, height } });
        } catch {
          flash("Image upload failed");
          return;
        }
      }
      setNotice(null);
    },
    [readOnly, viewCenter, boardId, addNode, flash, autoFit, groupAt, placeInGroup]
  );

  // ---------- global keyboard + paste ----------
  useEffect(() => {
    if (readOnly) return;

    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || !e.clipboardData) return;
      const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
      // Several images copied from another app usually arrive as HTML, with at most one as a file.
      const sources = imageSourcesInHtml(e.clipboardData.getData("text/html"));
      if (sources.length > files.length) {
        e.preventDefault();
        const at = viewCenter();
        setNotice(`Bringing in ${sources.length} images…`);
        resolveImageSources(sources).then(async ({ images, failed }) => {
          await addImages(images.length ? images : files, at);
          if (failed) {
            flash(
              `${failed} of ${sources.length} images are private to the app you copied from. Download them and drag the files in instead.`
            );
          }
        });
        return;
      }
      if (files.length) {
        e.preventDefault();
        addImages(files);
        return;
      }
      // Cards copied from this or another board.
      const cards = e.clipboardData.getData(CLIP_TYPE);
      if (cards) {
        try {
          const copied = parseBoardDoc(JSON.parse(cards));
          if (copied.nodes.length) {
            e.preventDefault();
            const minX = Math.min(...copied.nodes.map((n) => n.position.x));
            const minY = Math.min(...copied.nodes.map((n) => n.position.y));
            const target = viewCenter();
            insertClones(copied.nodes, copied.edges, (n) => ({
              x: target.x - NOTE_WIDTH / 2 + n.position.x - minX,
              y: target.y - 24 + n.position.y - minY,
            }));
            return;
          }
        } catch {}
      }
      const text = e.clipboardData.getData("text/plain").trim();
      if (!text) return;
      e.preventDefault();
      if (/^https?:\/\/\S+$/.test(text)) {
        const group = autoFit ? groupAt(viewCenter()) : null;
        const slot = group ? placeInGroup(group, NOTE_WIDTH + 40, 80) : null;
        addNode("link", { url: text }, slot ? { x: slot.x + NOTE_WIDTH / 2, y: slot.y + 24 } : undefined);
        return;
      }
      // A list or a ChatGPT-style reply: headings become groups, bullets and paragraphs become cards.
      const sections = parsePaste(text);
      if (!sections) {
        const group = autoFit ? groupAt(viewCenter()) : null;
        const slot = group ? placeInGroup(group, NOTE_WIDTH, estimateCardHeight(text)) : null;
        addNode("note", { text, color: "yellow" }, slot ? { x: slot.x + NOTE_WIDTH / 2, y: slot.y + 24 } : undefined);
        return;
      }
      const start = viewCenter();
      const left = snap(start.x - NOTE_WIDTH / 2, grid);
      const PAD = GRID;
      const HEAD = 48;
      const SECTION_GAP = 60;
      const PER_ROW = 4;
      const added: Node[] = [];
      let x = left;
      let y = snap(start.y, grid);
      let rowHeight = 0;
      let cardCount = 0;

      sections.forEach((section, index) => {
        if (index > 0 && index % PER_ROW === 0) {
          x = left;
          y += snap(rowHeight + SECTION_GAP, grid);
          rowHeight = 0;
        }
        const cols = Math.min(3, Math.max(1, section.cards.length));
        const boxes: Box[] = section.cards.map((card, i) => ({
          id: uid(),
          x: i % cols,
          y: Math.floor(i / cols) * 1000, // keeps gridLayout's reading order equal to the pasted order
          w: NOTE_WIDTH,
          h: estimateCardHeight(card),
        }));
        const inFrame = section.title !== null;
        const layout = gridLayout(boxes, { x: x + (inFrame ? PAD : 0), y: y + (inFrame ? HEAD : 0) }, { cols, snapToGrid: grid });
        const width = Math.max(layout.width, NOTE_WIDTH) + (inFrame ? PAD * 2 : 0);
        const height = (section.cards.length ? layout.height : 40) + (inFrame ? HEAD + PAD : 0);
        if (inFrame) {
          added.push({
            id: uid(),
            type: "frame",
            position: { x, y },
            data: { title: section.title, color: "white", ...groupStyle() },
            style: { width, height },
            zIndex: -1,
          });
        }
        boxes.forEach((box, i) => {
          added.push({
            id: box.id,
            type: "note",
            position: layout.positions.get(box.id)!,
            data: { text: section.cards[i], color: "yellow" },
            selected: true,
          });
        });
        cardCount += section.cards.length;
        x += snap(width + SECTION_GAP, grid);
        rowHeight = Math.max(rowHeight, height);
      });

      setNodes((ns) => [...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), ...added]);
      const groups = sections.filter((section) => section.title).length;
      flash(`Added ${cardCount} cards${groups ? ` in ${groups} group${groups > 1 ? "s" : ""}` : ""}`);
    };

    // Copy / cut selected cards. Other apps get their text; boards get the cards themselves.
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || !e.clipboardData) return;
      if (window.getSelection()?.toString()) return;
      const picked = nodesRef.current.filter((n) => n.selected);
      if (picked.length === 0) return;
      const selected = withGroupContents(picked, nodesRef.current);
      const ids = new Set(selected.map((n) => n.id));
      const doc = serialize(selected, edgesRef.current.filter((edge) => ids.has(edge.source) && ids.has(edge.target)));
      e.clipboardData.setData(CLIP_TYPE, JSON.stringify(doc));
      e.clipboardData.setData("text/plain", selected.map((n) => textOf(n, entityMap)).filter(Boolean).join("\n\n"));
      e.preventDefault();
      if (e.type === "cut") {
        setNodes((ns) => ns.filter((n) => !ids.has(n.id)));
        setEdges((es) => es.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target)));
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setNodes((ns) => ns.map((n) => (n.selected ? n : { ...n, selected: true })));
        return;
      }
      if (mod || e.altKey) return;
      const selected = nodes.filter((n) => n.selected);
      if (e.key === "Enter" && selected.length === 1) {
        e.preventDefault();
        setEditingId(selected[0].id);
        return;
      }
      // Just start typing: any letter or digit drops a new card where the mouse is.
      if (e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key) && mouse.current) {
        e.preventDefault();
        addNode("note", { text: e.key, color: "yellow" }, undefined, { edit: true });
      }
    };

    document.addEventListener("paste", onPaste);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("keydown", onKey);
    };
  }, [readOnly, addImages, addNode, viewCenter, setNodes, setEdges, flash, undo, redo, nodes, grid, insertClones, duplicateSelected, entityMap, groupStyle, autoFit, groupAt, placeInGroup]);

  // ---------- toolbar actions ----------
  const selectedNodes = nodes.filter((n) => n.selected);
  const recolor = (color: string) =>
    setNodes((ns) => ns.map((n) => (n.selected && (n.type === "note" || n.type === "frame") ? { ...n, data: { ...n.data, color } } : n)));
  const hasText = (n: Node) => n.type === "note" || n.type === "frame" || n.type === "image" || n.type === "link";
  const canStyleText = (n: Node) => !!n.selected && hasText(n);
  const setFont = (font: string) => {
    lastTextStyle.current = { ...lastTextStyle.current, font };
    setNodes((ns) => ns.map((n) => (canStyleText(n) ? { ...n, data: { ...n.data, font } } : n)));
  };
  const stepSize = (delta: number) => {
    const step = (current?: string) => {
      const i = Math.max(0, (BOARD_SIZES as readonly string[]).indexOf(current ?? "s"));
      return BOARD_SIZES[Math.min(BOARD_SIZES.length - 1, Math.max(0, i + delta))];
    };
    const first = nodesRef.current.find(canStyleText);
    if (first) lastTextStyle.current = { ...lastTextStyle.current, size: step(first.data.size) };
    setNodes((ns) => ns.map((n) => (canStyleText(n) ? { ...n, data: { ...n.data, size: step(n.data.size) } } : n)));
  };
  /** Give every card and group title on the board the font and size of the selected one. */
  const applyTextStyleToAll = () => {
    const source = nodesRef.current.find(canStyleText);
    if (!source) return;
    const { font, size } = source.data as { font?: string; size?: string };
    lastTextStyle.current = { font, size };
    setNodes((ns) => ns.map((n) => (hasText(n) ? { ...n, data: { ...n.data, font, size } } : n)));
    setFontOpen(false);
    flash("All cards and group titles now match. Undo with ⌘Z.");
  };
  const [fontOpen, setFontOpen] = useState(false);

  /** Step the selected cards' text through left, centre, right. */
  const selectedAlign = boardAlign(selectedNodes.find(hasText)?.data.align);
  const cycleAlign = () => {
    const align = BOARD_ALIGNS[(BOARD_ALIGNS.indexOf(selectedAlign) + 1) % BOARD_ALIGNS.length];
    lastTextStyle.current = { ...lastTextStyle.current, align };
    setNodes((ns) => ns.map((n) => (canStyleText(n) ? { ...n, data: { ...n.data, align } } : n)));
  };

  /** Turn the selected images a quarter turn clockwise. The card's width and height swap to match. */
  const rotateImages = () => {
    setNodes((ns) =>
      ns.map((n) => {
        if (!n.selected || n.type !== "image") return n;
        const turn = String((Number(n.data.rotate ?? 0) + 90) % 360);
        const { w, h } = sizeOf(n);
        return { ...n, data: { ...n.data, rotate: turn }, style: { ...n.style, width: h, height: w } };
      })
    );
  };

  /** Add a decorative title to the selected cards, or take it off if they all have one. */
  const takesHeading = (n: Node) => !!n.selected && (n.type === "note" || n.type === "image");
  /** Turn the decorative header band on or off for the selected groups. */
  const selectedFrames = selectedNodes.filter((n) => n.type === "frame");
  const framesHaveBanner = selectedFrames.length > 0 && selectedFrames.every((n) => n.data.banner);
  const toggleGroupHeader = () => {
    setNodes((ns) =>
      ns.map((n) => {
        if (!n.selected || n.type !== "frame") return n;
        const { banner: _old, ...rest } = n.data as Record<string, unknown>;
        void _old;
        return { ...n, data: framesHaveBanner ? rest : { ...rest, banner: "1" } };
      })
    );
  };
  /** Give every group on the board the selected group's header look: band on/off, font, size and alignment. */
  const applyGroupStyleToAll = () => {
    const source = selectedFrames[0];
    if (!source) return;
    const keys = ["banner", "font", "size", "align"] as const;
    setNodes((ns) =>
      ns.map((n) => {
        if (n.type !== "frame" || n.id === source.id) return n;
        const data: Record<string, unknown> = { ...n.data };
        for (const key of keys) {
          if (source.data[key]) data[key] = source.data[key];
          else delete data[key];
        }
        return { ...n, data };
      })
    );
    flash("All groups now match this one. Undo with ⌘Z.");
  };
  const toggleHeading = () => {
    const targets = nodesRef.current.filter(takesHeading);
    if (targets.length === 0) return;
    const remove = targets.every((n) => n.data.heading !== undefined);
    setNodes((ns) =>
      ns.map((n) => {
        if (!takesHeading(n)) return n;
        const { heading, ...rest } = n.data as Record<string, unknown>;
        return { ...n, data: remove ? rest : { ...rest, heading: heading ?? "" } };
      })
    );
    setHeadingEditId(!remove && targets.length === 1 ? targets[0].id : null);
  };

  /** Board-wide text settings: set the font or size of every card, caption and group title at once. */
  const [allTextOpen, setAllTextOpen] = useState(false);
  const setAllText = (patch: { font?: string; size?: string; align?: string }) => {
    lastTextStyle.current = { ...lastTextStyle.current, ...patch };
    setNodes((ns) => ns.map((n) => (hasText(n) ? { ...n, data: { ...n.data, ...patch } } : n)));
  };
  const noteNodes = nodes.filter(hasText);
  const sharedFont = noteNodes.length && noteNodes.every((n) => (n.data.font ?? "grotesk") === (noteNodes[0].data.font ?? "grotesk")) ? (noteNodes[0].data.font ?? "grotesk") : null;
  const sharedAlign = noteNodes.length && noteNodes.every((n) => boardAlign(n.data.align) === boardAlign(noteNodes[0].data.align)) ? boardAlign(noteNodes[0].data.align) : null;
  const sharedSize = noteNodes.length && noteNodes.every((n) => (n.data.size ?? "s") === (noteNodes[0].data.size ?? "s")) ? (noteNodes[0].data.size ?? "s") : null;
  const removeSelected = () => {
    const ids = new Set(selectedNodes.map((n) => n.id));
    setNodes((ns) => ns.filter((n) => !ids.has(n.id)));
    setEdges((es) => es.filter((e) => !e.selected && !ids.has(e.source) && !ids.has(e.target)));
  };

  /** Line the selected cards up in a grid. With one group selected, tidies the cards inside it and fits the group to them. */
  const tidy = () => {
    const all = nodesRef.current;
    const selected = all.filter((n) => n.selected);
    const frame = selected.length === 1 && selected[0].type === "frame" ? selected[0] : null;
    const targets = frame ? all.filter((n) => n.type !== "frame" && belongsTo(frame, n, all)) : selected.filter((n) => n.type !== "frame");
    if (targets.length < (frame ? 1 : 2)) {
      flash(frame ? "This group has no cards to tidy" : "Select two or more cards to tidy");
      return;
    }
    const boxes: Box[] = targets.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, ...sizeOf(n) }));
    // Space above the first row: just a margin when the title floats above as a header, otherwise room for the title.
    const frameTop = frame ? (frame.data.banner ? FRAME_HEADER_INSET + 8 : (parseFloat(frame.data.headH) || FRAME_TITLE_HEIGHT) + 8) : 0;
    const origin = frame
      ? { x: frame.position.x + GRID, y: frame.position.y + frameTop }
      : { x: Math.min(...boxes.map((b) => b.x)), y: Math.min(...boxes.map((b) => b.y)) };
    // Rows wrap at the width the group (or the selected cards) already takes up, so tidying keeps its shape.
    const maxWidth = frame
      ? sizeOf(frame).w - GRID * 2
      : Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x));
    const layout = gridLayout(boxes, origin, { snapToGrid: grid, maxWidth });
    setNodes((ns) =>
      ns.map((n) => {
        const position = layout.positions.get(n.id);
        if (position) return { ...n, position };
        if (frame && n.id === frame.id) {
          return { ...n, style: { ...n.style, width: Math.max(layout.width + GRID * 2, 200), height: Math.max(layout.height + frameTop + GRID, 140) } };
        }
        return n;
      })
    );
  };

  /**
   * Tidy the whole board: line up the cards inside every group and fit each group to them, set the
   * groups out in rows with even gaps (keeping the rows and order they are already roughly in), and
   * put any loose cards in a grid underneath.
   */
  const tidyAll = () => {
    const all = nodesRef.current;
    if (all.length === 0) return;
    const position = new Map<string, { x: number; y: number }>();
    const frameSize = new Map<string, { width: number; height: number }>();
    const frames = all.filter((n) => n.type === "frame");
    // Groups nested inside another group travel with it untouched; only outer groups are arranged.
    const outer = frames.filter((f) => !frames.some((g) => g.id !== f.id && isFullyInside(g, f)));
    const HEADER_ROOM = 90;
    const GAP_X = 80;

    // 1. Lay out each outer group's own cards, relative to the group's corner.
    const inner = new Map<string, { offsets: Map<string, { x: number; y: number }>; carried: Node[] }>();
    for (const frame of outer) {
      const top = frame.data.banner ? FRAME_HEADER_INSET + 8 : (parseFloat(frame.data.headH) || FRAME_TITLE_HEIGHT) + 8;
      const members = all.filter((n) => belongsTo(frame, n, all));
      const nested = members.filter((n) => n.type === "frame");
      const nestedCards = new Set(members.filter((n) => n.type !== "frame" && nested.some((f) => belongsTo(f, n, all))).map((n) => n.id));
      const cards = members.filter((n) => n.type !== "frame" && !nestedCards.has(n.id));
      const offsets = new Map<string, { x: number; y: number }>();
      if (nested.length === 0 && cards.length) {
        const boxes: Box[] = cards.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, ...sizeOf(n) }));
        const layout = gridLayout(boxes, { x: GRID, y: top }, { snapToGrid: grid, maxWidth: sizeOf(frame).w - GRID * 2 });
        for (const [id, p] of layout.positions) offsets.set(id, p);
        frameSize.set(frame.id, { width: Math.max(layout.width + GRID * 2, 200), height: Math.max(top + layout.height + GRID, 140) });
        inner.set(frame.id, { offsets, carried: [] });
      } else {
        // A group that holds other groups keeps its inside as it is and just moves as a block.
        frameSize.set(frame.id, { width: sizeOf(frame).w, height: sizeOf(frame).h });
        inner.set(frame.id, { offsets, carried: members });
      }
    }

    // 2. Set the outer groups out in rows.
    const rows: Node[][] = [];
    for (const frame of [...outer].sort((a, b) => a.position.y - b.position.y)) {
      const row = rows.find((r) => r.some((f) => frame.position.y < f.position.y + sizeOf(f).h * 0.6 && f.position.y < frame.position.y + sizeOf(frame).h * 0.6));
      if (row) row.push(frame);
      else rows.push([frame]);
    }
    const left = snap(Math.min(...all.map((n) => n.position.x)), grid);
    let y = snap(Math.min(...all.map((n) => n.position.y)), grid);
    for (const row of rows) {
      let x = left;
      let rowHeight = 0;
      for (const frame of row.sort((a, b) => a.position.x - b.position.x)) {
        const size = frameSize.get(frame.id)!;
        position.set(frame.id, { x, y });
        const { offsets, carried } = inner.get(frame.id)!;
        for (const [id, offset] of offsets) position.set(id, { x: x + offset.x, y: y + offset.y });
        for (const n of carried) position.set(n.id, { x: n.position.x + (x - frame.position.x), y: n.position.y + (y - frame.position.y) });
        x += snap(size.width + GAP_X, grid);
        rowHeight = Math.max(rowHeight, size.height);
      }
      y += snap(rowHeight + HEADER_ROOM, grid);
    }

    // 3. Loose cards go in a grid below the groups.
    const loose = all.filter((n) => n.type !== "frame" && !position.has(n.id));
    if (loose.length) {
      const boxes: Box[] = loose.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, ...sizeOf(n) }));
      const layout = gridLayout(boxes, { x: left, y }, { snapToGrid: grid });
      for (const [id, p] of layout.positions) position.set(id, p);
    }

    setNodes((ns) =>
      ns.map((n) => {
        const p = position.get(n.id);
        const size = frameSize.get(n.id);
        if (!p && !size) return n;
        return { ...n, position: p ?? n.position, style: size ? { ...n.style, ...size } : n.style };
      })
    );
    flash("Tidied the whole board. Undo with ⌘Z.");
  };

  /** Wrap the selected cards in a new group. */
  const groupSelected = () => {
    const targets = nodesRef.current.filter((n) => n.selected && n.type !== "frame");
    if (targets.length === 0) return;
    const boxes = targets.map((n) => ({ ...n.position, ...sizeOf(n) }));
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const id = uid();
    setNodes((ns) => [
      ...ns.map((n) => (n.selected ? { ...n, selected: false } : n)),
      {
        id,
        type: "frame",
        position: { x: minX - GRID, y: minY - 48 },
        data: { title: "", color: "white", ...groupStyle() },
        style: { width: maxX - minX + GRID * 2, height: maxY - minY + 48 + GRID },
        zIndex: -1,
      },
    ]);
    setEditingId(id);
  };

  /** Turn the selected card into a real archive entry, and the card into a canon card for it. */
  const [promoteOpen, setPromoteOpen] = useState(false);
  const promote = async (type: EntityType) => {
    setPromoteOpen(false);
    const node = selectedNodes[0];
    const text = String((node?.data as { text?: string })?.text ?? "").trim();
    if (!node || !text) return;
    const [first, ...rest] = text.split("\n");
    const name = window.prompt(`Name for the new ${type}`, first.slice(0, 80))?.trim();
    if (!name) return;
    const details = name === first.trim() ? rest.join("\n").trim() : text;
    try {
      const entity = await promoteCard(boardId, { type, name, details });
      setEntityList((list) => [...list, entity]);
      setNodes((ns) =>
        ns.map((n) => (n.id === node.id ? { ...n, type: "entity", data: { entityType: type, entityId: entity.id, name: entity.name } } : n))
      );
      flash(`Added ${entity.name} to the archive`);
    } catch {
      flash("Couldn't add that to the archive");
    }
  };

  const addEntityCard = (entity: BoardEntity, at?: { x: number; y: number }) =>
    addNode("entity", { entityType: entity.type, entityId: entity.id, name: entity.name }, at);

  // ---------- canon panel + search ----------
  const [canonOpen, setCanonOpen] = useState(false);
  const [canonQuery, setCanonQuery] = useState("");
  const onBoard = useMemo(
    () => new Set(nodes.filter((n) => n.type === "entity").map((n) => entityKey(n.data.entityType, n.data.entityId))),
    [nodes]
  );
  const canonResults = useMemo(() => {
    const q = canonQuery.trim().toLowerCase();
    return q ? entityList.filter((e) => e.name.toLowerCase().includes(q)) : entityList;
  }, [canonQuery, entityList]);

  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q ? nodes.filter((n) => textOf(n, entityMap).toLowerCase().includes(q)) : [];
  }, [searchQuery, nodes, entityMap]);
  const goToMatch = (index: number) => {
    if (matches.length === 0) return;
    const i = ((index % matches.length) + matches.length) % matches.length;
    const node = matches[i];
    const { w, h } = sizeOf(node);
    setSearchIndex(i);
    setCenter(node.position.x + w / 2, node.position.y + h / 2, { zoom: Math.max(getZoom(), 1), duration: 300 });
    setNodes((ns) => ns.map((n) => (n.selected === (n.id === node.id) ? n : { ...n, selected: n.id === node.id })));
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
  };

  const selectedCards = selectedNodes.filter((n) => n.type !== "frame");
  const canColor = selectedNodes.some((n) => n.type === "note" || n.type === "frame");
  const canText = selectedNodes.some((n) => n.type === "note" || n.type === "frame" || n.type === "image" || n.type === "link");
  const canTidy = selectedCards.length > 1 || (selectedNodes.length === 1 && selectedNodes[0].type === "frame");
  const canPromote = !!storyName && selectedNodes.length === 1 && selectedNodes[0].type === "note" && !!selectedNodes[0].data.text;

  const [copied, setCopied] = useState(false);
  const copyContext = async () => {
    try {
      await copyAsync(async () => {
        if (!readOnly) await flush();
        return getBoardContext(boardId);
      });
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      flash("Couldn't copy, try again");
    }
  };

  // Toolbar menus close when you click anywhere outside them, or press Escape.
  const anyMenuOpen = fontOpen || allTextOpen || snapOpen || promoteOpen;
  useEffect(() => {
    if (!anyMenuOpen) return;
    const closeAll = () => {
      setFontOpen(false);
      setAllTextOpen(false);
      setSnapOpen(false);
      setPromoteOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.("[data-menu]")) closeAll();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [anyMenuOpen]);

  const ctx: Ctx = {
    readOnly,
    isPublic: mode === "public",
    entities: entityMap,
    editingId,
    setEditingId,
    headingEditId,
    setHeadingEditId,
    frameTitleResized,
    setInteracting,
    updateData,
    addConnectedNote,
    mentionables,
    mentionPattern,
  };

  return (
    <BoardContext.Provider value={ctx}>
      <div
        ref={wrapper}
        className={`arc-board h-full w-full ${readOnly ? "arc-board-readonly" : ""}`}
        onMouseMove={(e) => {
          mouse.current = { x: e.clientX, y: e.clientY };
        }}
        onMouseLeave={() => {
          mouse.current = null;
        }}
        onDoubleClick={(e) => {
          if (readOnly) return;
          if (!(e.target as HTMLElement).classList.contains("react-flow__pane")) return;
          addNode("note", { text: "", color: "yellow" }, screenToFlowPosition({ x: e.clientX, y: e.clientY }), { edit: true });
        }}
        onDragOver={(e) => {
          if (!readOnly) e.preventDefault();
        }}
        onDrop={(e) => {
          if (readOnly) return;
          e.preventDefault();
          const dragged = e.dataTransfer.getData(ENTITY_DRAG_TYPE);
          if (dragged) {
            const entity = entityMap.get(dragged);
            if (entity) addEntityCard(entity, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
            return;
          }
          const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
          if (files.length) {
            addImages(files, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
            return;
          }
          const url = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
          if (/^https?:\/\/\S+$/.test(url.trim())) {
            addNode("link", { url: url.trim() }, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
          }
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChangeGuided}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onEdgeDoubleClick={(_e, edge) => {
            if (readOnly) return;
            const label = window.prompt("Label this connection", typeof edge.label === "string" ? edge.label : "");
            if (label === null) return;
            setEdges((es) => es.map((x) => (x.id === edge.id ? { ...x, label: label.trim() || undefined } : x)));
          }}
          // Publish the zoom level to CSS, so resize and connect handles can stay a constant size on screen.
          onInit={(instance) => wrapper.current?.style.setProperty("--board-zoom", String(instance.getZoom()))}
          onMove={(_event, viewport) => wrapper.current?.style.setProperty("--board-zoom", String(viewport.zoom))}
          onPaneClick={() => setEditingId(null)}
          connectionMode={ConnectionMode.Loose}
          defaultEdgeOptions={EDGE_DEFAULTS}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          elementsSelectable={!readOnly}
          deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
          selectionMode={SelectionMode.Partial}
          selectionOnDrag={!readOnly && !coarse}
          panOnDrag={readOnly || coarse ? true : [1, 2]}
          panOnScroll
          zoomOnDoubleClick={false}
          snapToGrid={grid && !readOnly}
          snapGrid={[GRID, GRID]}
          elevateNodesOnSelect={false}
          minZoom={0.1}
          maxZoom={2.5}
          fitView
          fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
        >
          {!readOnly && <GuideLines guides={guides} />}
          {grid && !readOnly ? (
            <Background variant={BackgroundVariant.Lines} gap={GRID} color="#2b2038" />
          ) : (
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#4a3a5e" />
          )}
          <Controls showInteractive={false} />
          {nodes.length > 8 && <MiniMap pannable zoomable className="!hidden sm:!block" />}

          {mode !== "public" && (
            <Panel position="top-left" className="!m-3">
              <div className="flex items-center gap-2 rounded-xl border bg-popover/95 px-2 py-1.5 shadow-sm backdrop-blur">
                <Link href="/boards" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted" title="All boards">
                  <ArrowLeft className="h-4 w-4" />
                </Link>
                <input
                  value={title}
                  readOnly={readOnly}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-40 truncate bg-transparent text-sm font-semibold outline-none sm:w-56"
                />
                {storyName && <span className="hidden text-xs text-muted-foreground md:inline">{storyName}</span>}
                {!readOnly && (
                  <span className={`pl-2 pr-2.5 text-xs ${saveState === "error" ? "text-red-500" : "text-muted-foreground"}`}>
                    {!ready ? "Loading…" : saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved, retrying" : "Saved"}
                  </span>
                )}
                {readOnly && <span className="pl-2 pr-2.5 text-xs text-muted-foreground">View only</span>}
              </div>

              {searchOpen && (
                <div className="mt-2 flex w-72 items-center gap-1.5 rounded-xl border bg-popover/95 px-2.5 py-1.5 shadow-sm backdrop-blur">
                  <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <input
                    autoFocus
                    value={searchQuery}
                    placeholder="Find a card…"
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSearchIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") goToMatch(matches[searchIndex]?.selected ? searchIndex + (e.shiftKey ? -1 : 1) : searchIndex);
                      if (e.key === "Escape") closeSearch();
                    }}
                  />
                  {searchQuery && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {matches.length ? `${Math.min(searchIndex + 1, matches.length)} of ${matches.length}` : "No matches"}
                    </span>
                  )}
                  <button type="button" onClick={closeSearch} className="rounded p-0.5 text-muted-foreground hover:bg-muted" title="Close search">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {canonOpen && !readOnly && (
                <div className="mt-2 flex max-h-[60vh] w-72 flex-col rounded-xl border bg-popover/95 shadow-sm backdrop-blur">
                  <div className="flex items-center gap-1.5 border-b px-2.5 py-1.5">
                    <input
                      value={canonQuery}
                      placeholder="Filter canon…"
                      className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                      onChange={(e) => setCanonQuery(e.target.value)}
                    />
                    <button type="button" onClick={() => setCanonOpen(false)} className="rounded p-0.5 text-muted-foreground hover:bg-muted" title="Close">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="nowheel overflow-y-auto p-1.5">
                    {entityList.length === 0 && (
                      <p className="px-2 py-3 text-xs text-muted-foreground">
                        This story has no archive entries yet. Select a card and use &ldquo;Make canon&rdquo; to create one.
                      </p>
                    )}
                    {ENTITY_TYPES.map((type) => {
                      const items = canonResults.filter((e) => e.type === type);
                      if (items.length === 0) return null;
                      return (
                        <div key={type} className="mb-1.5">
                          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{type}s</div>
                          {items.map((entity) => {
                            const key = entityKey(entity.type, entity.id);
                            return (
                              <button
                                key={key}
                                type="button"
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData(ENTITY_DRAG_TYPE, key);
                                  e.dataTransfer.effectAllowed = "copy";
                                }}
                                onClick={() => addEntityCard(entity)}
                                title="Drag onto the board, or click to add"
                                className="flex w-full cursor-grab items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted active:cursor-grabbing"
                              >
                                {entity.image ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={entity.image} alt="" className="h-7 w-7 shrink-0 rounded object-cover" draggable={false} />
                                ) : (
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-muted">{ENTITY_ICON[entity.type]}</span>
                                )}
                                <span className="min-w-0 flex-1 truncate">{entity.name}</span>
                                {onBoard.has(key) && <span className="text-[11px] text-muted-foreground">on board</span>}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Panel>
          )}

          {mode === "public" && (
            <Panel position="top-left" className="!m-3">
              <div className="flex items-center gap-2 rounded-xl border bg-popover/95 px-2 py-1.5 shadow-sm backdrop-blur">
                <span className="max-w-[60vw] truncate px-1.5 text-sm font-semibold">{title}</span>
                {storyName && <span className="hidden text-xs text-muted-foreground md:inline">{storyName}</span>}
                <span className="pl-2 pr-2.5 text-xs text-muted-foreground">View only</span>
              </div>
            </Panel>
          )}
          {mode === "public" && initialToken && (
            <Panel position="top-right" className="!m-3">
              <div className="flex items-center gap-1.5 rounded-xl border bg-popover/95 px-2 py-1.5 shadow-sm backdrop-blur">
                <a
                  href={`/share/${initialToken}/raw`}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-foreground hover:bg-muted"
                  data-tip="Open a plain-text version of this board"
                >
                  <Copy className="h-4 w-4" />
                  <span className="hidden sm:inline">Text version</span>
                </a>
              </div>
            </Panel>
          )}

          {mode !== "public" && (
            <Panel position="top-right" className="!m-3">
              <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-xl border bg-popover/95 px-2 py-1.5 shadow-sm backdrop-blur">
                {!readOnly && (
                  <>
                    <ToolButton onClick={() => addNode("note", { text: "", color: "yellow" }, undefined, { edit: true })} title="New card (or double-click the board)">
                      <StickyNote className="h-4 w-4" />
                      <span className="hidden sm:inline">Card</span>
                    </ToolButton>
                    <ToolButton onClick={() => addNode("frame", { title: "", color: "white" }, undefined, { style: { width: 400, height: 280 } })} title="New group: a labelled box to collect cards in">
                      <FrameIcon className="h-4 w-4" />
                      <span className="hidden sm:inline">Group</span>
                    </ToolButton>
                    {selectedNodes.length === 0 && nodes.length > 1 && (
                      <ToolButton onClick={tidyAll} title="Tidy all: line up the cards in every group, space the groups evenly and grid any loose cards">
                        <LayoutGrid className="h-4 w-4" />
                        <span className="hidden sm:inline">Tidy all</span>
                      </ToolButton>
                    )}
                    {storyName && (
                      <ToolButton onClick={() => setCanonOpen((open) => !open)} title="Add characters, locations, worlds and objects from the archive" active={canonOpen}>
                        <Library className="h-4 w-4" />
                        <span className="hidden sm:inline">Canon</span>
                      </ToolButton>
                    )}
                    <div className="relative" data-menu>
                      <ToolButton onClick={() => setAllTextOpen((open) => !open)} title="Text: set the font and size of every card on this board" active={allTextOpen}>
                        <Type className="h-4 w-4" />
                        <span className="hidden sm:inline">Text</span>
                      </ToolButton>
                      {allTextOpen && (
                        <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border bg-popover p-2.5 text-sm shadow-lg">
                          <div className="mb-2 text-xs text-muted-foreground">Applies to every card, caption and group title. Undo with ⌘Z.</div>
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Size</div>
                          <div className="mb-3 grid grid-cols-5 gap-1">
                            {BOARD_SIZES.map((size) => (
                              <button
                                key={size}
                                type="button"
                                onClick={() => setAllText({ size })}
                                className={`rounded-md border px-1 py-1.5 text-xs font-medium uppercase hover:bg-muted ${sharedSize === size ? "border-primary" : "border-transparent"}`}
                              >
                                {size}
                              </button>
                            ))}
                          </div>
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Align</div>
                          <div className="mb-3 grid grid-cols-3 gap-1">
                            {BOARD_ALIGNS.map((align) => {
                              const Icon = ALIGN_ICON[align];
                              return (
                                <button
                                  key={align}
                                  type="button"
                                  aria-label={`Align ${align}`}
                                  onClick={() => setAllText({ align })}
                                  className={`flex justify-center rounded-md border px-1 py-1.5 hover:bg-muted ${sharedAlign === align ? "border-primary" : "border-transparent"}`}
                                >
                                  <Icon className="h-4 w-4" />
                                </button>
                              );
                            })}
                          </div>
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Font</div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {Object.entries(BOARD_FONTS).map(([key, font]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setAllText({ font: key })}
                                className={`rounded-md border px-2 py-2 text-left hover:bg-muted ${sharedFont === key ? "border-primary" : "border-transparent"}`}
                              >
                                <div className="text-lg leading-none" style={{ fontFamily: font.family }}>
                                  Aa Bb 12
                                </div>
                                <div className="mt-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">{font.label}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="relative" data-menu>
                      <ToolButton onClick={() => setSnapOpen((open) => !open)} title="How cards line up when you drag them" active={snapOpen}>
                        <Grid3x3 className="h-4 w-4" />
                        <span className="hidden sm:inline">{snapMode === "grid" ? "Grid" : snapMode === "guides" ? "Guides" : "Snap off"}</span>
                      </ToolButton>
                      {snapOpen && (
                        <div className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-lg border bg-popover py-1 text-sm shadow-lg">
                          {(
                            [
                              ["guides", "Smart guides", "Cards line up with their neighbours"],
                              ["grid", "Grid", "Cards snap to a fixed grid"],
                              ["off", "Off", "Cards go exactly where you drop them"],
                            ] as const
                          ).map(([mode, label, hint]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => {
                                setSnapMode(mode);
                                setSnapOpen(false);
                              }}
                              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-muted"
                            >
                              <Check className={`mt-0.5 h-4 w-4 shrink-0 ${snapMode === mode ? "" : "invisible"}`} />
                              <span>
                                <span className="block font-medium">{label}</span>
                                <span className="block text-xs text-muted-foreground">{hint}</span>
                              </span>
                            </button>
                          ))}
                          <div className="my-1 h-px bg-border" />
                          <button
                            type="button"
                            role="switch"
                            aria-checked={autoFit}
                            onClick={() => setAutoFit(!autoFit)}
                            className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-muted"
                          >
                            <Check className={`mt-0.5 h-4 w-4 shrink-0 ${autoFit ? "" : "invisible"}`} />
                            <span>
                              <span className="block font-medium">Groups grow to fit</span>
                              <span className="block text-xs text-muted-foreground">
                                Paste or drop onto a group and the card goes inside it, with the group resizing around it
                              </span>
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
                <ToolButton onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))} title="Find a card (⌘F)" active={searchOpen}>
                  <Search className="h-4 w-4" />
                </ToolButton>
                <div className="mx-1 h-5 w-px bg-border" />
                <ToolButton onClick={copyContext} title="Copy a text version of this board to paste into ChatGPT">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span className="hidden sm:inline">{copied ? "Copied" : "Copy context"}</span>
                </ToolButton>
                {!readOnly && (
                  <SharePopover boardId={boardId} storyName={storyName} initialVisibility={initialVisibility ?? "private"} initialToken={initialToken ?? null} />
                )}
              </div>
            </Panel>
          )}

          {!readOnly && nodes.length === 0 && (
            <Panel position="top-center" className="!pointer-events-none !mt-[30vh]">
              <div className="max-w-sm text-center text-sm text-muted-foreground">
                <div className="mb-1 text-base font-medium text-muted-foreground">Start dumping ideas</div>
                Double-click anywhere or just start typing. Paste text, links or images. Drag from a card&apos;s edge to connect it.
              </div>
            </Panel>
          )}

          {!readOnly && selectedNodes.length > 0 && (
            <Panel position="bottom-center" className="!mb-3">
              {notice && <div className="mb-1.5 text-center text-[11px] text-muted-foreground">{notice}</div>}
              <div className="flex items-center gap-1.5 rounded-xl border bg-popover/95 px-2 py-1.5 shadow-md backdrop-blur">
                {canColor && (
                  <>
                    {Object.entries(BOARD_COLORS).map(([name, c]) => (
                      <button
                        key={name}
                        type="button"
                        data-tip={`Colour: ${name}`}
                        aria-label={`Colour: ${name}`}
                        onClick={() => recolor(name)}
                        className="h-5 w-5 rounded-full border transition-transform hover:scale-110"
                        style={{ background: c.bg, borderColor: c.border }}
                      />
                    ))}
                    <div className="mx-1 h-5 w-px bg-border" />
                  </>
                )}
                {canText && (
                  <>
                    <ToolButton onClick={() => stepSize(-1)} title="Smaller text">
                      <AArrowDown className="h-4 w-4" />
                    </ToolButton>
                    <ToolButton onClick={() => stepSize(1)} title="Bigger text">
                      <AArrowUp className="h-4 w-4" />
                    </ToolButton>
                    <ToolButton onClick={cycleAlign} title={`Text is aligned ${selectedAlign}. Click to change (left, center, right).`}>
                      {(() => {
                        const Icon = ALIGN_ICON[selectedAlign];
                        return <Icon className="h-4 w-4" />;
                      })()}
                    </ToolButton>
                    <div className="relative" data-menu>
                      <ToolButton onClick={() => setFontOpen((open) => !open)} title="Font: change the typeface" active={fontOpen}>
                        <Type className="h-4 w-4" />
                        <span className="hidden sm:inline">Font</span>
                      </ToolButton>
                      {fontOpen && (
                        <div className="absolute bottom-full left-0 mb-2 grid w-64 grid-cols-2 gap-1.5 rounded-lg border bg-popover p-2 shadow-lg">
                          {Object.entries(BOARD_FONTS).map(([key, font]) => {
                            const current = selectedNodes.some((n) => (n.data.font ?? "grotesk") === key && hasText(n));
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setFont(key)}
                                className={`rounded-md border px-2 py-2 text-left hover:bg-muted ${current ? "border-primary" : "border-transparent"}`}
                              >
                                <div className="text-xl leading-none" style={{ fontFamily: font.family }}>
                                  Aa Bb 12
                                </div>
                                <div className="mt-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">{font.label}</div>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={applyTextStyleToAll}
                            title="Give every card on this board the selected card's font and size"
                            className="col-span-2 mt-1 rounded-md border px-2 py-2 text-center text-xs font-medium hover:bg-muted"
                          >
                            Use this font and size on all cards
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="mx-1 h-5 w-px bg-border" />
                  </>
                )}
                {selectedFrames.length > 0 && (
                  <ToolButton
                    onClick={toggleGroupHeader}
                    title="Header: show this group's title as a decorative band across the top. Its style follows the skin."
                    active={framesHaveBanner}
                  >
                    <Heading className="h-4 w-4" />
                    <span className="hidden sm:inline">Header</span>
                  </ToolButton>
                )}
                {selectedFrames.length === 1 && nodes.filter((n) => n.type === "frame").length > 1 && (
                  <ToolButton
                    onClick={applyGroupStyleToAll}
                    title="All groups: give every group this one's header style (band, font, size and alignment)"
                  >
                    <Layers className="h-4 w-4" />
                    <span className="hidden sm:inline">All groups</span>
                  </ToolButton>
                )}
                {selectedNodes.some((n) => n.type === "note" || n.type === "image") && (
                  <ToolButton
                    onClick={toggleHeading}
                    title="Title: add or remove a decorative header on this card. Its style follows the skin."
                    active={selectedNodes.some((n) => (n.type === "note" || n.type === "image") && n.data.heading !== undefined)}
                  >
                    <Heading className="h-4 w-4" />
                    <span className="hidden sm:inline">Title</span>
                  </ToolButton>
                )}
                {selectedNodes.some((n) => n.type === "image") && (
                  <ToolButton onClick={rotateImages} title="Rotate: turn this image a quarter turn clockwise">
                    <RotateCw className="h-4 w-4" />
                  </ToolButton>
                )}
                <ToolButton onClick={duplicateSelected} title="Duplicate: make a copy (⌘D)">
                  <CopyPlus className="h-4 w-4" />
                </ToolButton>
                {canTidy && (
                  <ToolButton onClick={tidy} title="Tidy: line these up in a neat grid">
                    <LayoutGrid className="h-4 w-4" />
                    <span className="hidden sm:inline">Tidy</span>
                  </ToolButton>
                )}
                {selectedCards.length > 0 && (
                  <ToolButton onClick={groupSelected} title="Group: draw a labelled box around these">
                    <Group className="h-4 w-4" />
                    <span className="hidden sm:inline">Group</span>
                  </ToolButton>
                )}
                {canPromote && (
                  <div className="relative" data-menu>
                    <ToolButton onClick={() => setPromoteOpen((open) => !open)} title="Make canon: turn this card into a character, location, world or object" active={promoteOpen}>
                      <Sparkles className="h-4 w-4" />
                      <span className="hidden sm:inline">Make canon</span>
                    </ToolButton>
                    {promoteOpen && (
                      <div className="absolute bottom-full left-0 mb-2 w-40 overflow-hidden rounded-lg border bg-popover py-1 text-sm shadow-lg">
                        {ENTITY_TYPES.map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => promote(type)}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left capitalize hover:bg-muted"
                          >
                            <span>{ENTITY_ICON[type]}</span>
                            {type}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="mx-1 h-5 w-px bg-border" />
                <ToolButton onClick={removeSelected} title="Delete (⌫)">
                  <Trash2 className="h-4 w-4" />
                </ToolButton>
              </div>
            </Panel>
          )}
          {!readOnly && selectedNodes.length === 0 && (
            <Panel position="bottom-center" className="!mb-3 hidden md:block">
              <div className="rounded-full border bg-popover/90 px-3 py-1 text-[11px] text-muted-foreground shadow-sm">
                {notice ??
                  "Double-click or type to add · Tab adds a linked card · @ mentions canon · ⌘D duplicate · ⌘F find · drag empty space to select"}
              </div>
            </Panel>
          )}
          {readOnly && notice && (
            <Panel position="bottom-center" className="!mb-3">
              <div className="rounded-full border bg-popover/90 px-3 py-1 text-[11px] text-muted-foreground shadow-sm">{notice}</div>
            </Panel>
          )}
        </ReactFlow>
      </div>
    </BoardContext.Provider>
  );
}

function ToolButton({ children, onClick, title, active = false }: { children: ReactNode; onClick: () => void; title: string; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-tip={title}
      aria-label={title}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm hover:bg-muted ${active ? "bg-muted text-foreground" : "text-foreground"}`}
    >
      {children}
    </button>
  );
}

function SharePopover({
  boardId,
  storyName,
  initialVisibility,
  initialToken,
}: {
  boardId: string;
  storyName?: string | null;
  initialVisibility: "private" | "public";
  initialToken: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [visibility, setVisibility] = useState(initialVisibility);
  const [token, setToken] = useState(initialToken);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const publicUrl = token ? `${origin}/share/${token}` : "";
  const privateUrl = `${origin}/boards/${boardId}`;

  const change = async (next: "private" | "public") => {
    if (next === visibility) return;
    setBusy(true);
    try {
      const saved = await setBoardVisibility(boardId, next);
      setVisibility(saved.visibility as "private" | "public");
      setToken(saved.shareToken);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!window.confirm("Make a new public link? The current link will stop working.")) return;
    setBusy(true);
    try {
      const saved = await resetShareLink(boardId);
      setToken(saved.shareToken);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(key);
    window.setTimeout(() => setCopied(null), 2000);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
      >
        {visibility === "public" ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
        Share
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border bg-popover p-3 text-sm shadow-xl">
            <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {(["private", "public"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  disabled={busy}
                  onClick={() => change(v)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-medium ${
                    visibility === v ? "bg-popover shadow-sm" : "text-muted-foreground"
                  }`}
                >
                  {v === "public" ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {v === "public" ? "Public link" : "Private"}
                </button>
              ))}
            </div>

            {visibility === "private" ? (
              <>
                <p className="mb-2 text-muted-foreground">
                  {storyName ? `Only members of ${storyName} can open this board.` : "Only you can open this board."} ChatGPT
                  can&apos;t open it. Use <b>Copy context</b> and paste instead, or switch to a public link.
                </p>
                <LinkRow url={privateUrl} copied={copied === "private"} onCopy={() => copy(privateUrl, "private")} />
              </>
            ) : (
              <>
                <p className="mb-2 text-muted-foreground">
                  Anyone with this link can view the board, ChatGPT included. The page has a text version of every card
                  {storyName ? ", plus canon summaries for anything you @mention" : ""}.
                </p>
                {token && <LinkRow url={publicUrl} copied={copied === "public"} onCopy={() => copy(publicUrl, "public")} />}
                {token && (
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => copy(`${publicUrl}/raw`, "raw")}>
                      {copied === "raw" ? "Copied plain-text link" : "Copy plain-text link"}
                    </button>
                    <button type="button" disabled={busy} className="text-red-500 underline-offset-2 hover:underline" onClick={reset}>
                      Reset link
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function LinkRow({ url, copied, onCopy }: { url: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg border bg-muted/50 p-1 pl-2">
      <span className="flex-1 truncate font-mono text-xs text-muted-foreground">{url}</span>
      <button type="button" onClick={onCopy} className="rounded-md bg-popover px-2 py-1 text-xs font-medium shadow-sm hover:bg-muted">
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

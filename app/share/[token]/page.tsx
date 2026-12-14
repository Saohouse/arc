import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { buildBoardContext, entitiesOnBoard, getBoardEntities } from "@/lib/boards";
import { parseBoardDoc } from "@/lib/board-types";
import { BoardCanvas } from "@/components/arc/board/BoardCanvas";

export const dynamic = "force-dynamic";

async function loadPublicBoard(token: string) {
  const board = await prisma.board.findUnique({
    where: { shareToken: token },
    include: { story: { select: { name: true } } },
  });
  return board && board.visibility === "public" ? board : null;
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const board = await loadPublicBoard((await params).token);
  return {
    title: board ? `${board.title} · ARC board` : "ARC board",
    robots: { index: false, follow: false },
  };
}

// Public, read-only board. The text version is rendered on the server so that
// ChatGPT and other fetchers, which don't run JavaScript, can read the board.
export default async function SharedBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const board = await loadPublicBoard(token);
  if (!board) notFound();
  const context = await buildBoardContext(board);
  const entities = entitiesOnBoard(await getBoardEntities(board.storyId), board.data);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-4">
        <div className="text-xs uppercase tracking-[0.15em] text-muted-foreground">ARC board{board.story ? ` · ${board.story.name}` : ""}</div>
        <h1 className="mt-1 text-2xl font-bold">{board.title}</h1>
      </header>

      <div className="mb-8 h-[60vh] overflow-hidden rounded-xl border bg-background">
        <BoardCanvas boardId={board.id} title={board.title} doc={parseBoardDoc(board.data)} mode="public" entities={entities} />
      </div>

      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Text version</h2>
          <a href={`/share/${token}/raw`} className="text-sm text-muted-foreground hover:underline">
            Plain text
          </a>
        </div>
        <article className="whitespace-pre-wrap rounded-xl border bg-card p-5 font-mono text-[13px] leading-relaxed">
          {context}
        </article>
      </section>
    </div>
  );
}

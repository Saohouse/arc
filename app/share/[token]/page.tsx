import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { buildBoardContext, entitiesOnBoard, getBoardEntities } from "@/lib/boards";
import { parseBoardDoc, parseBoardLook } from "@/lib/board-types";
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

  const look = parseBoardLook(board.data) ?? { skin: "simple", mode: "light" as const };

  return (
    // The whole screen is the board, exactly as its owner sees it (same skin and mode), minus anything
    // that edits. `data-skin` and the mode class here restyle everything inside, whatever the visitor's
    // own settings are.
    <div data-skin={look.skin} className={`arc-skin-scope ${look.mode} arc-board-surface fixed inset-0 z-50 bg-background text-foreground`}>
      <BoardCanvas
        boardId={board.id}
        title={board.title}
        doc={parseBoardDoc(board.data)}
        mode="public"
        storyName={board.story?.name ?? null}
        shareToken={token}
        entities={entities}
      />
      {/* The text version stays in the page source for ChatGPT and other readers that don't run
          JavaScript; people use the "Text version" button instead. */}
      <article className="sr-only whitespace-pre-wrap">{context}</article>
    </div>
  );
}

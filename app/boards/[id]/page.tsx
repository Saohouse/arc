import { notFound } from "next/navigation";
import { after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { parseBoardLook } from "@/lib/board-types";
import { getBoardAccess, getBoardEntities } from "@/lib/boards";
import { cleanupBoardImages } from "@/lib/board-images";
import { parseBoardDoc } from "@/lib/board-types";
import { BoardCanvas } from "@/components/arc/board/BoardCanvas";

export default async function BoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const access = await getBoardAccess(id, user);
  if (!access) notFound();
  const { board, canEdit } = access;
  const entities = await getBoardEntities(board.storyId);
  const doc = parseBoardDoc(board.data);
  const look = parseBoardLook(board.data);

  // Once the page is sent, clear out uploaded images that were removed from the board over a day ago.
  // (The day's grace means an undo, or an upload in another tab, never points at a deleted file.)
  if (canEdit) {
    const inUse = new Set(doc.nodes.filter((n) => n.type === "image").map((n) => String(n.data.url)));
    after(() => cleanupBoardImages(board.id, inUse));
  }

  return (
    // Full-bleed: sits over the main column, beside the desktop sidebar and under the mobile header.
    <div className="fixed inset-0 top-16 arc-board-surface z-30 bg-background lg:left-72 lg:top-0">
      <BoardCanvas
        boardId={board.id}
        title={board.title}
        doc={doc}
        mode={canEdit ? "edit" : "view"}
        storyName={board.story?.name ?? null}
        visibility={board.visibility === "public" ? "public" : "private"}
        shareToken={board.shareToken}
        entities={entities}
        isOwner={board.ownerId === user?.id}
        look={look ? `${look.skin}:${look.mode}` : null}
      />
    </div>
  );
}

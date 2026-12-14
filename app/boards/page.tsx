import Link from "next/link";
import { redirect } from "next/navigation";
import { Globe, Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getCurrentStory } from "@/lib/story";
import { parseBoardDoc } from "@/lib/board-types";
import { NewBoardButton, DeleteBoardButton } from "@/components/arc/board/BoardListActions";

function cardCount(data: unknown) {
  return parseBoardDoc(data).nodes.filter((n) => n.type !== "frame").length;
}

function VisibilityBadge({ visibility }: { visibility: string }) {
  const isPublic = visibility === "public";
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
      {isPublic ? <Globe className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
      {isPublic ? "Public link" : "Private"}
    </span>
  );
}

export default async function BoardsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?from=/boards");
  const story = await getCurrentStory();

  const [storyBoard, boards] = await Promise.all([
    story ? prisma.board.findUnique({ where: { storyId: story.id } }) : null,
    prisma.board.findMany({
      where: { ownerId: user.id, storyId: null },
      orderBy: { updatedAt: "desc" },
    }),
  ]);

  return (
    <div className="space-y-8 sm:space-y-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2 sm:space-y-3">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight">🧠 Boards</h1>
          <p className="text-sm sm:text-base text-muted-foreground tracking-tight">
            Brain-dump canvases. Share one as a link, or copy its context into ChatGPT.
          </p>
        </div>
        <NewBoardButton />
      </div>

      {story && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">Story board</h2>
          <Link
            href="/boards/story"
            className="card-enhanced group block p-6 sm:p-8 hover:scale-[1.01] transition-transform touch-manipulation"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-lg font-semibold tracking-tight">{storyBoard?.title ?? `${story.name} board`}</div>
              {storyBoard && <VisibilityBadge visibility={storyBoard.visibility} />}
            </div>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {storyBoard
                ? `${cardCount(storyBoard.data)} cards · shared with everyone in ${story.name} · @mention characters, locations, worlds and objects`
                : `One board for ${story.name}, shared with its members. @mention canon and it comes along in the context.`}
            </p>
          </Link>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">My boards</h2>
        {boards.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No standalone boards yet. Make one for anything: a new idea, research, references. Only you can see it unless you share a link.
          </p>
        ) : (
          <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {boards.map((board) => (
              <div key={board.id} className="card-enhanced group relative p-5 hover:scale-[1.01] transition-transform">
                <Link href={`/boards/${board.id}`} className="absolute inset-0" aria-label={board.title} />
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold tracking-tight">{board.title}</div>
                  <DeleteBoardButton id={board.id} title={board.title} />
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                  <VisibilityBadge visibility={board.visibility} />
                  <span>{cardCount(board.data)} cards</span>
                  <span>· {board.updatedAt.toISOString().slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

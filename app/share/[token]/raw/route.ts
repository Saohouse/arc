import { prisma } from "@/lib/prisma";
import { buildBoardContext } from "@/lib/boards";

// Plain-text version of a public board, for tools that prefer raw text.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const board = await prisma.board.findUnique({
    where: { shareToken: token },
    include: { story: { select: { name: true } } },
  });
  if (!board || board.visibility !== "public") {
    return new Response("Not found", { status: 404 });
  }
  return new Response(await buildBoardContext(board), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

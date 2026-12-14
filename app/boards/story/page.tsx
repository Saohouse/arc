import { redirect } from "next/navigation";
import { requireStory } from "@/lib/story";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateStoryBoard } from "@/lib/boards";

// Opens the current story's board, creating it the first time.
export default async function StoryBoardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?from=/boards/story");
  const story = await requireStory();
  const board = await getOrCreateStoryBoard(story, user);
  redirect(`/boards/${board.id}`);
}

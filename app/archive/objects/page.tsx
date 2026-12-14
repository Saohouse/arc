import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireStory } from "@/lib/story";
import { RoleGate } from "@/components/arc/RoleGate";
import { ObjectsPageClient } from "./ObjectsPageClient";
import { buildObjectsContext } from "@/lib/export-context";

export default async function ObjectsPage() {
  const currentStory = await requireStory();
  const [objects, customTags] = await Promise.all([
    prisma.object.findMany({
      where: { storyId: currentStory.id },
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        category: true,
        imageUrl: true,
        tags: true,
        order: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.tag.findMany({
      where: { storyId: currentStory.id },
      select: { name: true, color: true },
    }),
  ]);

  const tagColorMap = new Map<string, string | null>(
    customTags.map((t) => [t.name, t.color])
  );

  const exportContext = await buildObjectsContext(currentStory.id, currentStory.name);

  return (
    <ObjectsPageClient
      storyId={currentStory.id}
      objects={objects}
      tagColorMap={tagColorMap}
      exportContext={exportContext}
      newObjectButton={
        <RoleGate allowedRoles={["editor", "admin"]}>
          <Link
            href="/archive/objects/new"
            className="inline-flex items-center justify-center rounded-lg bg-foreground px-5 py-2.5 text-sm font-medium text-background hover:bg-foreground/90 hover:scale-[1.02] hover:shadow-lg transition-all whitespace-nowrap touch-manipulation"
          >
            New object
          </Link>
        </RoleGate>
      }
    />
  );
}

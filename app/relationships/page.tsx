import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireStory } from "@/lib/story";
import { RelationshipGraph } from "@/components/arc/RelationshipGraph";
import { RoleGate } from "@/components/arc/RoleGate";
import { ExportContextButton } from "@/components/arc/ExportContextButton";
import { buildRelationshipsContext } from "@/lib/export-context";
import { calculateCompatibility, getCompatibilityIcon, getCompatibilityLabel, getCompatibilityColor, type CompatibilityScore } from "@/lib/compatibility";

export default async function RelationshipsPage() {
  const currentStory = await requireStory();
  const relationships = await prisma.relationship.findMany({
    where: { storyId: currentStory.id },
    orderBy: { createdAt: "desc" },
  });

  // Fetch all entities to resolve names
  const [characters, worlds, locations, objects] = await Promise.all([
    prisma.character.findMany({
      where: { storyId: currentStory.id },
      select: { id: true, name: true, psychologyTraits: true },
    }),
    prisma.world.findMany({
      where: { storyId: currentStory.id },
      select: { id: true, name: true },
    }),
    prisma.location.findMany({
      where: { storyId: currentStory.id },
      select: { id: true, name: true },
    }),
    prisma.object.findMany({
      where: { storyId: currentStory.id },
      select: { id: true, name: true },
    }),
  ]);

  // Create lookup maps
  const entityMap = new Map<string, string>();
  const characterTraitsMap = new Map<string, string>();
  characters.forEach((c) => {
    entityMap.set(`character-${c.id}`, c.name);
    characterTraitsMap.set(c.id, c.psychologyTraits || "");
  });
  worlds.forEach((w) => entityMap.set(`world-${w.id}`, w.name));
  locations.forEach((l) => entityMap.set(`location-${l.id}`, l.name));
  objects.forEach((o) => entityMap.set(`object-${o.id}`, o.name));

  const getEntityName = (type: string, id: string) => {
    return entityMap.get(`${type}-${id}`) || "Unknown";
  };

  const getEntityEmoji = (type: string) => {
    switch (type) {
      case "character":
        return "👤";
      case "world":
        return "🌍";
      case "location":
        return "📍";
      case "object":
        return "🔮";
      default:
        return "❓";
    }
  };

  // Prepare data for graph
  const graphData = relationships.map((rel) => ({
    id: rel.id,
    sourceType: rel.sourceType as "character" | "world" | "location" | "object",
    sourceId: rel.sourceId,
    sourceName: getEntityName(rel.sourceType, rel.sourceId),
    targetType: rel.targetType as "character" | "world" | "location" | "object",
    targetId: rel.targetId,
    targetName: getEntityName(rel.targetType, rel.targetId),
    type: rel.type,
  }));

  const exportContext = await buildRelationshipsContext(currentStory.id, currentStory.name);

  return (
    <div className="space-y-8">
      {/* Header Section - Mobile Optimized */}
      <div className="space-y-2 sm:space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex-1">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">🔗 Relationships</h1>
            <p className="text-sm sm:text-base text-muted-foreground mt-2 tracking-tight">
              Map connections between entities in your world.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ExportContextButton text={exportContext} />
          <RoleGate allowedRoles={["editor", "admin"]}>
            <Link
              href="/relationships/new"
              className="inline-flex items-center justify-center rounded-lg bg-foreground px-5 py-2.5 text-sm font-medium text-background hover:bg-foreground/90 hover:scale-[1.02] hover:shadow-lg transition-all whitespace-nowrap touch-manipulation"
            >
              New relationship
            </Link>
          </RoleGate>
          </div>
        </div>
      </div>

      {/* Graph View */}
      <section className="space-y-3">
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">Relationship Graph</h2>
        <RelationshipGraph relationships={graphData} />
      </section>

      {/* List View */}
      <section className="space-y-3">
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">All Relationships</h2>
        {relationships.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 sm:p-12 text-center text-sm text-muted-foreground">
            No relationships yet. Start connecting your characters, locations,
            worlds, and objects.
          </div>
        ) : (
          <div className="space-y-3">
            {relationships.map((rel) => {
              // Calculate compatibility for character-to-character relationships
              let compatibility: CompatibilityScore | null = null;
              if (rel.sourceType === "character" && rel.targetType === "character") {
                const sourceTraits = characterTraitsMap.get(rel.sourceId);
                const targetTraits = characterTraitsMap.get(rel.targetId);
                
                if (sourceTraits && targetTraits) {
                  const sourceTraitsList = sourceTraits.split(",").filter(Boolean);
                  const targetTraitsList = targetTraits.split(",").filter(Boolean);
                  
                  if (sourceTraitsList.length > 0 && targetTraitsList.length > 0) {
                    compatibility = calculateCompatibility(sourceTraitsList, targetTraitsList);
                  }
                }
              }

              return (
                <Link
                  key={rel.id}
                  href={`/relationships/${rel.id}`}
                  className="card-enhanced block p-5 sm:p-6 hover:scale-[1.01] transition-transform"
                >
                  <div className="flex items-center gap-3 text-base flex-wrap">
                    <span className="font-semibold">
                      {getEntityEmoji(rel.sourceType)}{" "}
                      {getEntityName(rel.sourceType, rel.sourceId)}
                    </span>
                    <span className="text-muted-foreground">→</span>
                    <span className="rounded bg-muted px-2 py-1 text-xs font-medium text-foreground">
                      {rel.type}
                    </span>
                    <span className="text-muted-foreground">→</span>
                    <span className="font-semibold">
                      {getEntityEmoji(rel.targetType)}{" "}
                      {getEntityName(rel.targetType, rel.targetId)}
                    </span>
                    {compatibility && (
                      <span
                        className={`ml-auto flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium ${getCompatibilityColor(compatibility.level)} bg-opacity-10`}
                        title={`Psychology Compatibility: ${compatibility.score}/100`}
                      >
                        <span>{getCompatibilityIcon(compatibility.level)}</span>
                        <span>{getCompatibilityLabel(compatibility.level)}</span>
                      </span>
                    )}
                  </div>
                  {rel.notes ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      {rel.notes}
                    </p>
                  ) : null}
                  {compatibility && (compatibility.warnings.length > 0 || compatibility.strengths.length > 0) && (
                    <div className="mt-3 space-y-1.5">
                      {compatibility.warnings.slice(0, 2).map((warning, i) => (
                        <div key={i} className="text-xs text-muted-foreground">
                          {warning}
                        </div>
                      ))}
                      {compatibility.strengths.slice(0, 1).map((strength, i) => (
                        <div key={i} className="text-xs text-muted-foreground">
                          {strength}
                        </div>
                      ))}
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

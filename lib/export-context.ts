import { prisma } from "./prisma";
import { parseTagsString } from "./tags";
import { getTraitById } from "./psychology-traits";
import {
  CHARACTER_TYPES,
  FRANK_DANIEL_SECTIONS,
} from "./frank-daniel-questions";

export function plainText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function intro(title: string, storyName: string) {
  return `# ${title}\nStory: ${storyName}\n\nUse this as canon context for the ${title.toLowerCase()} in this story.`;
}

function field(label: string, value: string | null | undefined) {
  const text = plainText(value);
  if (!text) return "";
  return `${label}: ${text.includes("\n") ? `\n${text}` : text}\n`;
}

function joinNames(values: string[]) {
  return values.filter(Boolean).join(", ");
}

function dateLabel(value: Date | null | undefined) {
  if (!value) return "";
  return value.toISOString().slice(0, 10);
}

function asRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry.trim()) record[key] = entry;
  }
  return record;
}

function wizardText(value: unknown) {
  const data = asRecord(value);
  const sections: string[] = [];

  for (const section of FRANK_DANIEL_SECTIONS) {
    const answers: string[] = [];
    for (const question of section.questions) {
      const raw = data[`${section.id}_${question.id}`];
      if (!raw?.trim()) continue;
      const answer =
        section.id === "character_type" && question.id === "type"
          ? CHARACTER_TYPES.find((type) => type.value === raw)?.label || raw
          : plainText(raw);
      if (!answer) continue;
      answers.push(`${question.question}\n${answer}`);
    }
    if (answers.length) {
      sections.push(`### ${section.title}\n${answers.join("\n\n")}`);
    }
  }

  return sections.length ? `\n## Character development\n${sections.join("\n\n")}\n` : "";
}

export async function buildLocationsContext(storyId: string, storyName: string) {
  const locations = await prisma.location.findMany({
    where: { storyId },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      summary: true,
      overview: true,
      tags: true,
      order: true,
      locationType: true,
      parentLocationId: true,
      residents: { select: { name: true }, orderBy: { name: "asc" } },
    },
  });

  if (locations.length === 0) {
    return `${intro("Locations", storyName)}\n\nNo locations yet.`;
  }

  const childrenOf = new Map<string | null, typeof locations>();
  for (const location of locations) {
    const parentId = location.parentLocationId;
    const siblings = childrenOf.get(parentId) ?? [];
    siblings.push(location);
    childrenOf.set(parentId, siblings);
  }

  const lines: string[] = [intro("Locations", storyName), ""];
  const seen = new Set<string>();

  const render = (location: (typeof locations)[number], depth: number) => {
    if (seen.has(location.id)) return;
    seen.add(location.id);
    const heading = "#".repeat(Math.min(depth + 2, 6));
    const type = location.locationType ? ` (${location.locationType})` : "";
    lines.push(`${heading} ${location.name}${type}`);
    const summary = field("Summary", location.summary);
    const overview = field("Overview", location.overview);
    const tags = joinNames(parseTagsString(location.tags));
    const residents = joinNames(location.residents.map((resident) => resident.name));
    if (summary) lines.push(summary.trimEnd());
    if (overview) lines.push(overview.trimEnd());
    if (tags) lines.push(`Tags: ${tags}`);
    if (residents) lines.push(`Residents: ${residents}`);
    lines.push("");
    for (const child of childrenOf.get(location.id) ?? []) {
      render(child, depth + 1);
    }
  };

  for (const root of childrenOf.get(null) ?? []) render(root, 0);
  for (const location of locations) render(location, 0);

  return lines.join("\n").trim();
}

export async function buildCharactersContext(storyId: string, storyName: string) {
  const characters = await prisma.character.findMany({
    where: { storyId },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: {
      name: true,
      title: true,
      bio: true,
      tags: true,
      psychologyTraits: true,
      wizardData: true,
      homeLocation: { select: { name: true } },
    },
  });

  if (characters.length === 0) {
    return `${intro("Characters", storyName)}\n\nNo characters yet.`;
  }

  const blocks = characters.map((character) => {
    const traits = parseTagsString(character.psychologyTraits)
      .map((id) => getTraitById(id)?.name ?? id)
      .join(", ");
    const lines = [`## ${character.name}`];
    const title = field("Title", character.title);
    const home = field("Home", character.homeLocation?.name);
    const tags = joinNames(parseTagsString(character.tags));
    const bio = field("Bio", character.bio);
    if (title) lines.push(title.trimEnd());
    if (home) lines.push(home.trimEnd());
    if (tags) lines.push(`Tags: ${tags}`);
    if (traits) lines.push(`Psychology: ${traits}`);
    if (bio) lines.push(bio.trimEnd());
    lines.push(wizardText(character.wizardData).trimEnd());
    return lines.filter(Boolean).join("\n");
  });

  return `${intro("Characters", storyName)}\n\n${blocks.join("\n\n")}`;
}

export async function buildWorldsContext(storyId: string, storyName: string) {
  const worlds = await prisma.world.findMany({
    where: { storyId },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: { name: true, summary: true, overview: true, tags: true },
  });

  if (worlds.length === 0) {
    return `${intro("Worlds", storyName)}\n\nNo worlds yet.`;
  }

  const blocks = worlds.map((world) => {
    const lines = [`## ${world.name}`];
    const summary = field("Summary", world.summary);
    const overview = field("Overview", world.overview);
    const tags = joinNames(parseTagsString(world.tags));
    if (summary) lines.push(summary.trimEnd());
    if (overview) lines.push(overview.trimEnd());
    if (tags) lines.push(`Tags: ${tags}`);
    return lines.join("\n");
  });

  return `${intro("Worlds", storyName)}\n\n${blocks.join("\n\n")}`;
}

export async function buildObjectsContext(storyId: string, storyName: string) {
  const objects = await prisma.object.findMany({
    where: { storyId },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: { name: true, category: true, description: true, tags: true },
  });

  if (objects.length === 0) {
    return `${intro("Objects", storyName)}\n\nNo objects yet.`;
  }

  const blocks = objects.map((object) => {
    const lines = [`## ${object.name}`];
    const category = field("Category", object.category);
    const description = field("Description", object.description);
    const tags = joinNames(parseTagsString(object.tags));
    if (category) lines.push(category.trimEnd());
    if (description) lines.push(description.trimEnd());
    if (tags) lines.push(`Tags: ${tags}`);
    return lines.join("\n");
  });

  return `${intro("Objects", storyName)}\n\n${blocks.join("\n\n")}`;
}

export async function buildEpisodesContext(storyId: string, storyName: string) {
  const [episodes, characters, objects] = await Promise.all([
    prisma.episode.findMany({
      where: { storyId },
      orderBy: { episodeNumber: "asc" },
      include: {
        scenes: {
          orderBy: { sceneNumber: "asc" },
          include: { location: { select: { name: true } } },
        },
      },
    }),
    prisma.character.findMany({
      where: { storyId },
      select: { id: true, name: true },
    }),
    prisma.object.findMany({
      where: { storyId },
      select: { id: true, name: true },
    }),
  ]);

  if (episodes.length === 0) {
    return `${intro("Episodes", storyName)}\n\nNo episodes yet.`;
  }

  const characterNames = new Map(characters.map((character) => [character.id, character.name]));
  const objectNames = new Map(objects.map((object) => [object.id, object.name]));
  const namesFor = (ids: string, lookup: Map<string, string>) =>
    joinNames(
      ids
        .split(",")
        .map((id) => lookup.get(id.trim()) || "")
        .filter(Boolean)
    );

  const blocks = episodes.map((episode) => {
    const lines = [
      `## Episode ${episode.episodeNumber}: ${episode.title}`,
      `Status: ${episode.status}`,
    ];
    const published = dateLabel(episode.publishDate);
    if (published) lines.push(`Publish date: ${published}`);
    const description = field("Description", episode.description);
    const script = field("Script", episode.script);
    if (description) lines.push(description.trimEnd());
    if (script) lines.push(script.trimEnd());

    if (episode.scenes.length) {
      lines.push("", "### Scenes");
      for (const scene of episode.scenes) {
        lines.push("", `#### ${scene.sceneNumber}. ${scene.title}`);
        if (scene.location?.name) lines.push(`Location: ${scene.location.name}`);
        const cast = namesFor(scene.characterIds, characterNames);
        const props = namesFor(scene.objectIds, objectNames);
        if (cast) lines.push(`Characters: ${cast}`);
        if (props) lines.push(`Objects: ${props}`);
        const content = field("What happens", scene.content);
        const notes = field("Notes", scene.notes);
        if (content) lines.push(content.trimEnd());
        if (notes) lines.push(notes.trimEnd());
      }
    }

    return lines.join("\n");
  });

  return `${intro("Episodes", storyName)}\n\n${blocks.join("\n\n")}`;
}

export async function buildRelationshipsContext(storyId: string, storyName: string) {
  const [relationships, characters, worlds, locations, objects] = await Promise.all([
    prisma.relationship.findMany({
      where: { storyId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.character.findMany({ where: { storyId }, select: { id: true, name: true } }),
    prisma.world.findMany({ where: { storyId }, select: { id: true, name: true } }),
    prisma.location.findMany({ where: { storyId }, select: { id: true, name: true } }),
    prisma.object.findMany({ where: { storyId }, select: { id: true, name: true } }),
  ]);

  if (relationships.length === 0) {
    return `${intro("Relationships", storyName)}\n\nNo relationships yet.`;
  }

  const names = new Map<string, string>();
  characters.forEach((item) => names.set(`character-${item.id}`, item.name));
  worlds.forEach((item) => names.set(`world-${item.id}`, item.name));
  locations.forEach((item) => names.set(`location-${item.id}`, item.name));
  objects.forEach((item) => names.set(`object-${item.id}`, item.name));

  const blocks = relationships.map((relationship) => {
    const source = names.get(`${relationship.sourceType}-${relationship.sourceId}`) || "Unknown";
    const target = names.get(`${relationship.targetType}-${relationship.targetId}`) || "Unknown";
    const lines = [
      `## ${source} (${relationship.sourceType}) — ${relationship.type} — ${target} (${relationship.targetType})`,
    ];
    const notes = field("Notes", relationship.notes);
    if (notes) lines.push(notes.trimEnd());
    return lines.join("\n");
  });

  return `${intro("Relationships", storyName)}\n\n${blocks.join("\n\n")}`;
}

export async function buildTimelineContext(storyId: string, storyName: string) {
  const [sagas, arcs, episodes, characters, locations] = await Promise.all([
    prisma.saga.findMany({ where: { storyId }, orderBy: { number: "asc" } }),
    prisma.arc.findMany({
      where: { storyId },
      orderBy: { startEpisodeNumber: "asc" },
      include: { saga: { select: { name: true } } },
    }),
    prisma.episode.findMany({
      where: { storyId },
      orderBy: { episodeNumber: "asc" },
      include: {
        scenes: {
          orderBy: { sceneNumber: "asc" },
          include: { location: { select: { name: true } } },
        },
      },
    }),
    prisma.character.findMany({ where: { storyId }, select: { id: true, name: true } }),
    prisma.location.findMany({ where: { storyId }, select: { id: true, name: true } }),
  ]);

  if (sagas.length === 0 && arcs.length === 0 && episodes.length === 0) {
    return `${intro("Timeline", storyName)}\n\nNo timeline entries yet.`;
  }

  const characterNames = new Map(characters.map((character) => [character.id, character.name]));
  const locationNames = new Map(locations.map((location) => [location.id, location.name]));
  const lines = [intro("Timeline", storyName), ""];

  if (sagas.length) {
    lines.push("## Sagas");
    for (const saga of sagas) {
      lines.push("", `### ${saga.number}. ${saga.name}`, `Status: ${saga.status}`);
      const start = dateLabel(saga.startDate);
      const end = dateLabel(saga.endDate);
      if (start || end) lines.push(`Dates: ${start || "?"} – ${end || "?"}`);
      const description = field("Description", saga.description);
      if (description) lines.push(description.trimEnd());
    }
    lines.push("");
  }

  if (arcs.length) {
    lines.push("## Arcs");
    for (const arc of arcs) {
      lines.push("", `### ${arc.name}`, `Type: ${arc.type}`, `Status: ${arc.status}`);
      if (arc.saga?.name) lines.push(`Saga: ${arc.saga.name}`);
      if (arc.startEpisodeNumber || arc.endEpisodeNumber) {
        lines.push(
          `Episodes: ${arc.startEpisodeNumber ?? "?"}–${arc.endEpisodeNumber ?? "?"}`
        );
      }
      if (arc.characterId && characterNames.get(arc.characterId)) {
        lines.push(`Character: ${characterNames.get(arc.characterId)}`);
      }
      if (arc.locationId && locationNames.get(arc.locationId)) {
        lines.push(`Location: ${locationNames.get(arc.locationId)}`);
      }
      const description = field("Description", arc.description);
      if (description) lines.push(description.trimEnd());
    }
    lines.push("");
  }

  if (episodes.length) {
    lines.push("## Episodes");
    for (const episode of episodes) {
      lines.push("", `### Episode ${episode.episodeNumber}: ${episode.title}`, `Status: ${episode.status}`);
      const description = field("Description", episode.description);
      if (description) lines.push(description.trimEnd());
      for (const scene of episode.scenes) {
        const where = scene.location?.name ? ` @ ${scene.location.name}` : "";
        lines.push(`- Scene ${scene.sceneNumber}: ${scene.title}${where}`);
        const content = plainText(scene.content);
        if (content) lines.push(`  ${content.replace(/\n/g, "\n  ")}`);
      }
    }
  }

  return lines.join("\n").trim();
}

export async function buildTagsContext(storyId: string, storyName: string) {
  const [customTags, characters, worlds, locations, objects] = await Promise.all([
    prisma.tag.findMany({ where: { storyId }, orderBy: { name: "asc" } }),
    prisma.character.findMany({ where: { storyId }, select: { name: true, tags: true } }),
    prisma.world.findMany({ where: { storyId }, select: { name: true, tags: true } }),
    prisma.location.findMany({ where: { storyId }, select: { name: true, tags: true } }),
    prisma.object.findMany({ where: { storyId }, select: { name: true, tags: true } }),
  ]);

  const usedBy = new Map<string, string[]>();
  const addUse = (tags: string, label: string) => {
    for (const tag of parseTagsString(tags)) {
      const names = usedBy.get(tag) ?? [];
      names.push(label);
      usedBy.set(tag, names);
    }
  };
  characters.forEach((item) => addUse(item.tags, `character ${item.name}`));
  worlds.forEach((item) => addUse(item.tags, `world ${item.name}`));
  locations.forEach((item) => addUse(item.tags, `location ${item.name}`));
  objects.forEach((item) => addUse(item.tags, `object ${item.name}`));

  const described = new Map(customTags.map((tag) => [tag.name, tag.description]));
  const names = new Set([...described.keys(), ...usedBy.keys()]);

  if (names.size === 0) {
    return `${intro("Tags", storyName)}\n\nNo tags yet.`;
  }

  const blocks = [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const lines = [`## ${name}`];
      const description = field("Description", described.get(name));
      const uses = usedBy.get(name) ?? [];
      if (description) lines.push(description.trimEnd());
      lines.push(uses.length ? `Used on: ${uses.join(", ")}` : "Used on: nothing yet");
      return lines.join("\n");
    });

  return `${intro("Tags", storyName)}\n\n${blocks.join("\n\n")}`;
}

export function formatContinuityContext({
  storyName,
  overallHealth,
  imageCompleteness,
  descriptionCompleteness,
  tagsCompleteness,
  issues,
}: {
  storyName: string;
  overallHealth: number;
  imageCompleteness: number;
  descriptionCompleteness: number;
  tagsCompleteness: number;
  issues: {
    severity: string;
    category: string;
    message: string;
    entityName?: string;
  }[];
}) {
  const lines = [
    intro("Continuity", storyName),
    "",
    `Overall health: ${overallHealth.toFixed(0)}%`,
    `With images: ${imageCompleteness.toFixed(0)}%`,
    `With descriptions: ${descriptionCompleteness.toFixed(0)}%`,
    `With tags: ${tagsCompleteness.toFixed(0)}%`,
    "",
    "## Issues",
  ];

  if (issues.length === 0) {
    lines.push("No continuity issues.");
  } else {
    for (const issue of issues) {
      const name = issue.entityName ? ` (${issue.entityName})` : "";
      lines.push(`- [${issue.severity}] ${issue.category}: ${issue.message}${name}`);
    }
  }

  return lines.join("\n");
}

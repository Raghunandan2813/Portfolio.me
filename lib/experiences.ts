import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { experiences, type ExperienceRow } from "@/db/schema";
import { buildCached } from "./build-cache";
import bundledExperiences from "@/app/data/experiences.json";

/**
 * Shape the experience feed renders. Kept separate from the DB row so the
 * page does not care that `points`/`skills` arrive as jsonb, and so a database
 * outage degrades to an empty section rather than a 500.
 */
export type Experience = {
  id: number;
  company: string;
  role: string;
  monogram: string;
  logo: string | null;
  linkedin: string | null;
  date: string;
  location: string;
  current: boolean;
  description: string | null;
  points: string[];
  skills: string[];
  /** Always true in the public feed; the admin list uses it to mark hidden rows. */
  published: boolean;
};

function toExperience(row: ExperienceRow): Experience {
  return {
    id: row.id,
    company: row.company,
    role: row.role,
    // Fall back to the first letter so a row without a logo still renders.
    monogram: row.monogram || row.company.charAt(0).toUpperCase(),
    logo: row.logoUrl,
    linkedin: row.linkedinUrl,
    date: row.date,
    location: row.location,
    current: row.current,
    description: row.description,
    points: Array.isArray(row.points) ? row.points : [],
    skills: Array.isArray(row.skills) ? row.skills : [],
    published: row.published,
  };
}

/** Every role in display order. Throws when the database is unreachable. */
async function loadExperiences(): Promise<Experience[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(experiences)
    .orderBy(asc(experiences.sortOrder), asc(experiences.id));
  return rows.map(toExperience);
}

/** The resume copy in app/data/experiences.json, shaped like database rows. */
function bundledFeed(): Experience[] {
  return bundledExperiences.map((row, index) => ({
    // Negative ids cannot collide with a serial primary key.
    id: -(index + 1),
    company: row.company,
    role: row.role,
    monogram: row.monogram || row.company.charAt(0).toUpperCase(),
    logo: row.logoUrl,
    linkedin: row.linkedinUrl,
    date: row.date,
    location: row.location,
    current: row.current,
    description: row.description,
    points: row.points,
    skills: row.skills,
    published: true,
  }));
}

/**
 * Public feed: published roles only.
 *
 * Falls back to the resume copy rather than an empty section, the same way
 * projects fall back to their bundled list. A build that runs while the
 * database is down (a paused Supabase project, say) would otherwise bake a
 * blank Experience section into the static page until the next deploy.
 *
 * Only on error, not on an empty table: deleting every role from /admin is a
 * deliberate choice and should stay deleted.
 */
export async function listExperiences(): Promise<Experience[]> {
  const rows = await buildCached("experiences", async () => {
    try {
      return await loadExperiences();
    } catch (error) {
      console.error("Failed to load experiences; serving the bundled resume copy", error);
      return bundledFeed();
    }
  });
  return rows.filter((row) => row.published);
}

/**
 * Admin list: every role, hidden ones included. Uncached — the dashboard is
 * `force-dynamic` and has to show a toggle taking effect on the next render.
 *
 * No bundled fallback here: those rows have no database ids, so offering them
 * for editing would only produce failed saves. An outage shows as an empty list.
 */
export async function listAllExperiences(): Promise<Experience[]> {
  try {
    return await loadExperiences();
  } catch (error) {
    console.error("Failed to load experiences", error);
    return [];
  }
}

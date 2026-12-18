import { cachedJson } from "@/lib/cache";
import { GITHUB_USERNAME, githubFetch, githubGraphQL } from "@/lib/github";
import { readEnv } from "@/lib/env";

type GithubEvent = { created_at: string; type: string };

/** Date (YYYY-MM-DD) -> { count, level }. */
type DayMap = Record<string, { count: number; level: number }>;

type CalendarResponse = {
  viewer: {
    contributionsCollection: {
      contributionCalendar: {
        totalContributions: number;
        weeks: {
          contributionDays: {
            date: string;
            contributionCount: number;
            contributionLevel: string;
          }[];
        }[];
      };
    };
  };
};

const WINDOW_DAYS = 365; // full year, matching GitHub's own graph
/**
 * Keyed by everything that changes the stored shape: the data source and the
 * window length. Keying on version alone meant a config change kept serving
 * the previous payload until its TTL expired — which looked like the change
 * having had no effect.
 */
function cacheKey(hasToken: boolean) {
  return `github:activity:${hasToken ? "full" : "public"}:${WINDOW_DAYS}d`;
}
const CACHE_TTL_SECONDS = 60 * 60 * 3;

const LEVELS: Record<string, number> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

const CONTRIBUTIONS_QUERY = `
  query ContributionCalendar($from: DateTime!, $to: DateTime!) {
    viewer {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              contributionLevel
            }
          }
        }
      }
    }
  }
`;

function windowBounds() {
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(to.getUTCDate() - (WINDOW_DAYS - 1));
  from.setUTCHours(0, 0, 0, 0);
  return { from, to };
}

/**
 * Full contribution calendar for the authenticated user, private included.
 *
 * `viewer` rather than `user(login:)` on purpose: the private totals are only
 * returned for the account that owns the token.
 */
async function fetchFullCalendar(): Promise<DayMap> {
  const { from, to } = windowBounds();

  const data = await githubGraphQL<CalendarResponse>(CONTRIBUTIONS_QUERY, {
    from: from.toISOString(),
    to: to.toISOString(),
  });

  const days: DayMap = {};
  for (const week of data.viewer.contributionsCollection.contributionCalendar.weeks) {
    for (const day of week.contributionDays) {
      days[day.date] = {
        count: day.contributionCount,
        // GitHub's own quartiles, so the shading matches the profile page.
        level: LEVELS[day.contributionLevel] ?? 0,
      };
    }
  }
  return days;
}

function levelFromCount(count: number) {
  if (count === 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

/** Public-only fallback: no token, or no full calendar fresh or stored. */
async function fetchPublicEventCounts(): Promise<DayMap> {
  const response = await githubFetch(
    `/users/${GITHUB_USERNAME}/events/public?per_page=100`,
  );
  const events = (await response.json()) as GithubEvent[];

  const counts: Record<string, number> = {};
  for (const event of events) {
    const date = event.created_at.slice(0, 10);
    counts[date] = (counts[date] ?? 0) + 1;
  }

  const days: DayMap = {};
  for (const [date, count] of Object.entries(counts)) {
    days[date] = { count, level: levelFromCount(count) };
  }
  return days;
}

/**
 * Grid is rebuilt per request rather than cached, so a cached response still
 * ends on today's date instead of the day it was stored.
 *
 * The range is snapped back to the preceding Sunday so that each column of the
 * 7-row grid is a real calendar week, the way GitHub renders it. Without that,
 * rows would not line up with days of the week.
 */
function buildDays(days: DayMap) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const start = new Date(today);
  start.setUTCDate(today.getUTCDate() - (WINDOW_DAYS - 1));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());

  const out: { date: string; count: number; level: number }[] = [];
  for (const cursor = new Date(start); cursor <= today; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const key = cursor.toISOString().slice(0, 10);
    const entry = days[key];
    out.push({ date: key, count: entry?.count ?? 0, level: entry?.level ?? 0 });
  }

  return out;
}

export async function GET() {
  /**
   * Preference order: a fresh full calendar, then the last full calendar that
   * was stored, and only then public events. When the token dies (expired,
   * revoked, or missing read:user) the stale full calendar is still the
   * better picture: public events cover a few weeks of public activity, so
   * storing them under the "full" key, as the previous in-fetch fallback
   * did, overwrote a year of history with an almost empty grid.
   */
  const result =
    (readEnv("GITHUB_TOKEN")
      ? await cachedJson(cacheKey(true), CACHE_TTL_SECONDS, fetchFullCalendar)
      : null) ?? (await cachedJson(cacheKey(false), CACHE_TTL_SECONDS, fetchPublicEventCounts));
  const days = buildDays(result?.value ?? {});

  return Response.json(
    {
      days,
      totalContributions: days.reduce((sum, day) => sum + day.count, 0),
      activeDays: days.filter((day) => day.count > 0).length,
      stale: result ? !result.fresh : true,
    },
    {
      headers: {
        // Short browser cache: the server-side cache already absorbs upstream
        // calls, so a long stale-while-revalidate only delays fresh data
        // reaching the visitor.
        "Cache-Control": "public, max-age=60, stale-while-revalidate=600",
      },
    },
  );
}

/**
 * Seeds the `experiences` table with the roles from the current resume. Safe
 * to re-run — it skips any company that already has a row, so it will not
 * duplicate after the admin UI is in use.
 *
 *   node scripts/seed-experiences.mjs            insert missing roles only
 *   node scripts/seed-experiences.mjs --update   also overwrite existing roles
 *
 * `--update` re-syncs the text with the resume: role, dates, location, current,
 * description, bullets and skills. It leaves logo, LinkedIn link, monogram,
 * visibility and ordering alone, since those are tuned from /admin rather than
 * copied from the resume.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";

// drizzle-kit reads .env itself; this script is plain node, so parse it here.
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (!match) continue;
  const value = match[2].replace(/^['"]|['"]$/g, "");
  if (!process.env[match[1]]) process.env[match[1]] = value;
}

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) throw new Error("DIRECT_URL or DATABASE_URL required");

const sql = postgres(url, { prepare: false, max: 1 });

/**
 * The roles live in app/data/experiences.json, which the site also renders
 * when the database is unreachable, so the resume text exists in one place.
 * Tubo MI has no logo on purpose: the company is offsite with no public mark,
 * and the file that used to sit there was TurboML's brand, a different company.
 */
const rows = JSON.parse(readFileSync("app/data/experiences.json", "utf8")).map((row) => ({
  company: row.company,
  role: row.role,
  monogram: row.monogram,
  logo_url: row.logoUrl,
  linkedin_url: row.linkedinUrl,
  date: row.date,
  location: row.location,
  current: row.current,
  description: row.description,
  points: row.points,
  skills: row.skills,
  sort_order: row.sortOrder,
}));

const update = process.argv.includes("--update");

let inserted = 0;
let updated = 0;
for (const row of rows) {
  const existing = await sql`select id from experiences where company = ${row.company}`;
  if (existing.length > 0 && update) {
    await sql`
      update experiences set
        role = ${row.role}, date = ${row.date}, location = ${row.location},
        current = ${row.current}, description = ${row.description},
        points = ${sql.json(row.points)}, skills = ${sql.json(row.skills)}
      where company = ${row.company}
    `;
    console.log(`update ${row.company}`);
    updated += 1;
    continue;
  }
  if (existing.length > 0) {
    console.log(`skip   ${row.company} (already present; pass --update to overwrite)`);
    continue;
  }
  await sql`
    insert into experiences
      (company, role, monogram, logo_url, linkedin_url, date, location, current, description, points, skills, sort_order)
    values
      (${row.company}, ${row.role}, ${row.monogram}, ${row.logo_url}, ${row.linkedin_url},
       ${row.date}, ${row.location}, ${row.current}, ${row.description},
       ${sql.json(row.points)}, ${sql.json(row.skills)}, ${row.sort_order})
  `;
  console.log(`insert ${row.company}`);
  inserted += 1;
}

const [{ count }] = await sql`select count(*)::int as count from experiences`;
console.log(`\ninserted ${inserted}, updated ${updated}; experiences table now holds ${count} rows`);
await sql.end();

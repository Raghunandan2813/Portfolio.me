/**
 * Sets the admin password directly, with no email involved.
 *
 * The in-app reset depends on Supabase's built-in mailer, which sends only a
 * few messages an hour, and on opening the link in the same browser that asked
 * for it. When either fails you are locked out of /admin. This goes around
 * both: it uses the service role key from .env (which already has full control
 * of the project) to set the password on the ADMIN_EMAIL user.
 *
 * Run it yourself, in a real terminal, from the project folder:
 *
 *   node scripts/set-admin-password.mjs
 *
 * The password is typed at a hidden prompt and sent only to Supabase.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (!match) continue;
  const value = match[2].replace(/^['"]|['"]$/g, "");
  if (!process.env[match[1]]) process.env[match[1]] = value;
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
if (!url || !serviceKey || !adminEmail) {
  console.error("Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and ADMIN_EMAIL in .env");
  process.exit(1);
}

const MIN_LENGTH = 8; // matches app/admin/password/page.tsx

/**
 * Reads answers through one buffered line iterator, created on first use, so
 * no typed line is dropped between prompts. readline's own output is silenced
 * entirely (prompts are written directly), so the password never echoes.
 */
let rl;
let lines;
async function askHidden(question) {
  if (!lines) {
    rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });
    rl._writeToOutput = () => {};
    lines = rl[Symbol.asyncIterator]();
  }
  process.stdout.write(question);
  const { value, done } = await lines.next();
  process.stdout.write("\n");
  return done ? "" : value;
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "content-type": "application/json",
};

const list = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers });
if (!list.ok) {
  console.error(`Could not reach Supabase (${list.status}). Is the project paused?`);
  process.exit(1);
}
const { users = [] } = await list.json();
const user = users.find((candidate) => candidate.email?.toLowerCase() === adminEmail);
if (!user) {
  console.error(`No Supabase user for ADMIN_EMAIL. Create it under Authentication -> Users first.`);
  process.exit(1);
}

console.log(`Setting a new password for the admin account (${adminEmail}).`);
const password = await askHidden(`New password (at least ${MIN_LENGTH} characters): `);
const confirm = await askHidden("Type it again: ");
// Releases the terminal (and its raw mode) so the script can exit on its own.
rl.close();

if (password.length < MIN_LENGTH) {
  console.error(`Too short: use at least ${MIN_LENGTH} characters. Nothing was changed.`);
  process.exit(1);
}
if (password !== confirm) {
  console.error("The two passwords do not match. Nothing was changed.");
  process.exit(1);
}

const update = await fetch(`${url}/auth/v1/admin/users/${user.id}`, {
  method: "PUT",
  headers,
  body: JSON.stringify({ password }),
});
if (!update.ok) {
  const body = await update.json().catch(() => ({}));
  console.error(`Supabase refused the change (${update.status}): ${body.msg || body.message || body.error_description || "unknown error"}`);
  process.exit(1);
}

console.log("Done. Sign in at /admin/login with this email and the new password.");
process.exit(0);

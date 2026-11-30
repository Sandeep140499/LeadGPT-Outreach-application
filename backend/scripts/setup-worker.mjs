import { readFile, writeFile, chmod } from "node:fs/promises";
import { resolve } from "node:path";

const file = resolve(".env");
let contents;
try { contents = await readFile(file, "utf8"); }
catch { console.error("Your backend .env is missing. Apply this update inside your existing backend folder."); process.exit(1); }
const live = process.argv.includes("--live");
if (process.argv.slice(2).some(value => value !== "--live")) { console.error("Usage: npm run setup:worker [-- --live]"); process.exit(1); }
function set(name, value, replace) {
  const pattern = new RegExp("^[\\t ]*(?:export[\\t ]+)?" + name + "[\\t ]*=.*$", "gm");
  if (pattern.test(contents)) { if (replace) contents = contents.replace(pattern, name + "=" + value); }
  else contents = contents.replace(/\s*$/, "") + "\n" + name + "=" + value + "\n";
}
set("DRY_RUN", live ? "false" : "true", true);
set("WORKER_POLL_MS", "3000", false);
set("MAX_SEND_ATTEMPTS", "3", false);
set("DAILY_SEND_LIMIT", "20", false);
await writeFile(file, contents, { mode: 0o600 });
try { await chmod(file, 0o600); } catch { /* Windows uses its existing file ACL. */ }
console.log(live ? "Live sending enabled. Restart the API and worker. Live campaigns can send real email." : "Dry run enabled. Restart the API and worker. Simulated sends do not call the mail provider.");
console.log("Existing login and Nylas credentials were preserved.");

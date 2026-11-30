import { readFile, writeFile, chmod } from "node:fs/promises";
import { parse } from "dotenv";
import { rawDockerEnv } from "./webhook-setup-lib.mjs";
try {
  const contents = await readFile(".env", "utf8");
  await writeFile(".env.docker", rawDockerEnv(parse(contents)), { mode: 0o600 });
  try { await chmod(".env.docker", 0o600); } catch { /* Existing Windows ACL applies. */ }
  console.log("Private Docker environment generated. Credentials were not printed. Recreate API/worker services after configuration changes.");
} catch { console.error("Could not prepare the Docker environment. Run this command from your configured backend directory."); process.exitCode = 1; }

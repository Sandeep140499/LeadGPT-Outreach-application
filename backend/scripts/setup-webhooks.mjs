import { readFile, writeFile, rename, chmod } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parse } from "dotenv";
import { publicOrigin, registerWebhook, setEnvValue } from "./webhook-setup-lib.mjs";

try {
  const file = ".env"; let contents = await readFile(file, "utf8"); const config = parse(contents);
  const args = process.argv.slice(2); let originArgument; let rotate = false;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--url" && args[index + 1]) originArgument = args[++index];
    else if (args[index] === "--rotate") rotate = true;
    else throw new Error("Usage: npm run setup:webhooks [-- --url PUBLIC_HTTPS_ORIGIN] [--rotate]");
  }
  if (!originArgument) {
    const rl = createInterface({ input: stdin, output: stdout });
    try { originArgument = (await rl.question("Public HTTPS API URL" + (config.APP_URL ? " [" + config.APP_URL + "]" : "") + ": ")).trim() || config.APP_URL; }
    finally { rl.close(); }
  }
  if (!originArgument) throw new Error("Start your HTTPS tunnel and enter its public URL");
  const origin = publicOrigin(originArgument);
  const registered = await registerWebhook(config, origin, fetch, rotate);
  contents = setEnvValue(contents, "APP_URL", origin);
  contents = setEnvValue(contents, "NYLAS_WEBHOOK_ID", registered.id);
  contents = setEnvValue(contents, "NYLAS_WEBHOOK_SECRET", registered.secret);
  const temporary = ".env.webhook-setup.tmp";
  await writeFile(temporary, contents.trimEnd() + "\n", { mode: 0o600 }); await rename(temporary, file);
  try { await chmod(file, 0o600); } catch { /* Existing Windows ACL applies. */ }
  console.log(registered.reused ? "Existing webhook configuration retained." : "Nylas reply webhook configured.");
  console.log("Endpoint: " + origin + "/api/webhooks/nylas");
  console.log("Webhook secret saved privately in backend/.env. Existing login and mailbox settings were preserved.");
  console.log("Restart the API and worker. For Docker, regenerate docker:env and recreate those two services.");
} catch (error) { console.error(error instanceof Error ? error.message : "Webhook setup failed"); process.exitCode = 1; }

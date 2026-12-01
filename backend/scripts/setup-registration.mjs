import { readFile, writeFile, rename, chmod } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { parse } from "dotenv";
import { setEnvValue } from "./webhook-setup-lib.mjs";
try {
  if (process.argv.length > 2) throw new Error("Usage: npm run setup:registration (fresh single-operator setup only)");
  let contents;
  try { contents = await readFile(".env", "utf8"); }
  catch { contents = await readFile(".env.example", "utf8"); }
  const config = parse(contents);
  if (config.OPERATOR_EMAIL && config.OPERATOR_PASSWORD_HASH) {
    console.log("An operator is already configured. Registration stays closed; use your existing login in Swagger.");
    process.exit(0);
  }
  if (config.AUTH_MODE === "database" && config.OPERATOR_REGISTRATION_TOKEN) {
    console.log("Database registration setup already exists. Check GET /api/auth/registration; use your private token from .env only if registrationEnabled is true.");
    process.exit(0);
  }
  const token = randomBytes(32).toString("hex");
  for (const [key, value] of Object.entries({ AUTH_MODE: "database", OPERATOR_EMAIL: "", OPERATOR_PASSWORD_HASH: "", OPERATOR_REGISTRATION_TOKEN: token, ...(config.JWT_SECRET ? {} : { JWT_SECRET: randomBytes(32).toString("hex") }) })) {
    contents = setEnvValue(contents, key, value);
  }
  await writeFile(".env.registration-setup.tmp", contents, { mode: 0o600 });
  await rename(".env.registration-setup.tmp", ".env");
  try { await chmod(".env", 0o600); } catch { /* Existing Windows ACL applies. */ }
  console.log("Fresh single-operator registration enabled. Start/restart the API, then open /api/docs/.");
  console.log("Private setup token (keep locally): " + token);
  console.log("Use OperatorSetupToken in Swagger Authorize, register your email/password, then execute Login. Registration closes after the first operator.");
} catch (error) { console.error(error instanceof Error ? error.message : "Registration setup failed"); process.exitCode = 1; }

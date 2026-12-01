import { readFileSync, existsSync, writeFileSync, renameSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import bcrypt from "bcryptjs";
import { parse } from "dotenv";
import { z } from "zod";

const envPath = ".env";
if (!existsSync(envPath)) {
  throw new Error("Run this command from backend, where your .env file is located.");
}

let contents = readFileSync(envPath, "utf8");
const existing = parse(contents);
if (existing.AUTH_MODE === "database" && !process.argv.includes("--reset")) {
  console.log("Database operator mode is configured. Register/login through the API; this command will not replace that account.");
  process.exit(0);
}
if (existing.OPERATOR_PASSWORD_HASH && existing.JWT_SECRET && !process.argv.includes("--reset")) {
  console.log("Authentication is already configured. Use npm run setup:auth -- --reset to generate new credentials.");
  process.exit(0);
}

const rl = createInterface({ input: stdin, output: stdout });
let email;
try {
  email = (await rl.question("Operator login email [operator@example.com]: ")).trim().toLowerCase() || "operator@example.com";
} finally {
  rl.close();
}

if (!z.string().email().safeParse(email).success) {
  throw new Error("Enter a valid email address and run setup again.");
}

const password = randomBytes(24).toString("base64url");
const passwordHash = await bcrypt.hash(password, 12);
const secret = randomBytes(32).toString("hex");

function setValue(key, value) {
  const line = key + "=" + JSON.stringify(value);
  const pattern = new RegExp("^" + key + "=.*$", "m");
  if (pattern.test(contents)) contents = contents.replace(pattern, () => line);
  else contents = contents.trimEnd() + "\n" + line + "\n";
}

setValue("OPERATOR_EMAIL", email);
setValue("OPERATOR_PASSWORD_HASH", passwordHash);
setValue("JWT_SECRET", secret);
setValue("AUTH_MODE", "environment");
if (!existing.NODE_ENV) setValue("NODE_ENV", "development");
const temporaryPath = ".env.auth-setup.tmp";
writeFileSync(temporaryPath, contents.trimEnd() + "\n", { mode: 0o600 });
renameSync(temporaryPath, envPath);

console.log("\nAuthentication configured. Save these login details locally:");
console.log("Email: " + email);
console.log("Password: " + password);
console.log("Only the password hash is saved in .env. The JWT secret was generated automatically.");
console.log("Do not share these credentials or commit your .env file.");

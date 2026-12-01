import { writeFile, mkdir } from "node:fs/promises";
import { openapi } from "../src/docs/openapi.ts";
await mkdir("openapi", { recursive: true });
await writeFile("openapi/leadgpt.openapi.json", JSON.stringify(openapi, null, 2) + "\n");
console.log("OpenAPI JSON exported to openapi/leadgpt.openapi.json");

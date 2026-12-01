import SwaggerParser from "@apidevtools/swagger-parser";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { openapi } from "../src/docs/openapi.ts";
await SwaggerParser.validate(structuredClone(openapi));
assert.deepEqual(JSON.parse(await readFile("openapi/leadgpt.openapi.json", "utf8")), openapi, "Run npm run docs:export after editing the source contract");
const operations = Object.values(openapi.paths).flatMap(path => Object.entries(path).filter(([key]) => ["get", "post", "patch"].includes(key)).map(([, value]) => value));
assert.equal(new Set(operations.map(operation => operation.operationId)).size, operations.length);
console.log("OpenAPI 3.0 contract valid: " + operations.length + " unique operations; exported JSON matches source.");

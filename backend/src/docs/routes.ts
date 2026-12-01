import { createRequire } from "node:module";
import { Router, type Express } from "express";
import { openapi } from "./openapi.js";
import { docsCss, docsHtml, docsInit, workflowHtml } from "./ui.js";

const require = createRequire(import.meta.url);
const distribution = require("swagger-ui-dist") as { getAbsoluteFSPath(): string };
const assets = new Set(["swagger-ui.css", "swagger-ui-bundle.js", "swagger-ui-standalone-preset.js"]);
export function mountDocumentation(app: Express, enabled: boolean) {
  if (!enabled) {
    app.use(["/api/docs", "/api/openapi.json", "/api-docs"], (_req, res) => res.status(404).json({ error: "API documentation is disabled" }));
    return;
  }
  app.get("/api-docs", (_req, res) => res.redirect(308, "/api/docs/"));
  app.get("/api/docs", (req, res, next) => {
    if (req.path.endsWith("/")) { next(); return; }
    res.redirect(308, "/api/docs/");
  });
  app.get("/api/openapi.json", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(openapi);
  });
  const router = Router();
  router.use((_req, res, next) => {
    // Scope Swagger's dynamic styles to documentation only; API Helmet headers
    // and the raw signed-webhook middleware remain unchanged.
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/", (_req, res) => res.type("html").send(docsHtml));
  router.get("/workflow", (_req, res) => res.type("html").send(workflowHtml));
  router.get("/theme.css", (_req, res) => res.type("css").send(docsCss));
  router.get("/init.js", (_req, res) => res.type("application/javascript").send(docsInit));
  router.get("/assets/:asset", (req, res) => {
    if (!assets.has(req.params.asset)) { res.status(404).end(); return; }
    res.sendFile(req.params.asset, { root: distribution.getAbsoluteFSPath() });
  });
  router.use((_req, res) => res.status(404).json({ error: "Documentation asset not found" }));
  app.use("/api/docs", router);
}

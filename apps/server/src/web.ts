/**
 * Phase 17: zero-dependency web client hosting.
 * Serves the static SPA from apps/web/public. No traversal risk: only
 * exact filenames directly under the root are reachable, via a strict
 * character whitelist.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { notFoundError } from "@nume/core";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function defaultWebRoot(): string {
  const candidates = [
    process.env.WEB_ROOT,
    resolve(process.cwd(), "apps/web/public"),
    fileURLToPath(new URL("../../web/public/", import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(join(candidate, "index.html"))) return resolve(candidate);
  }
  // Fall back to the module-relative path; requests will 404 cleanly.
  return resolve(fileURLToPath(new URL("../../web/public/", import.meta.url)));
}

export interface WebOptions {
  root: string;
}

export async function webRoutes(app: FastifyInstance, opts: WebOptions): Promise<void> {
  const root = resolve(opts.root);
  const index = join(root, "index.html");

  app.get("/", async (_request, reply) => {
    if (!existsSync(index)) throw notFoundError("Web client is not installed");
    void reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store");
    return reply.send(createReadStream(index));
  });

  app.get("/:file", async (request, reply) => {
    const file = (request.params as { file: string }).file;
    if (!FILE_RE.test(file) || file.includes("..")) throw notFoundError("Not found");
    const full = join(root, file);
    if (!full.startsWith(root)) throw notFoundError("Not found");
    let stat;
    try {
      stat = statSync(full);
    } catch {
      throw notFoundError("Not found");
    }
    if (!stat.isFile()) throw notFoundError("Not found");
    const dot = file.lastIndexOf(".");
    const ext = dot === -1 ? "" : file.slice(dot);
    void reply
      .type(CONTENT_TYPES[ext] ?? "application/octet-stream")
      .header("Cache-Control", "no-store");
    return reply.send(createReadStream(full));
  });
}

import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

/**
 * Serve the built frontend (`web/dist`) and fall back to index.html for client-side routes such
 * as `/g/123`, so a page reload or a shared link works. API and auth paths are never rewritten.
 * Returns false (and registers nothing) when the build is missing, so the API still runs alone.
 */
export async function registerStatic(app: FastifyInstance, dir: string): Promise<boolean> {
  const root = path.resolve(dir);
  if (!existsSync(path.join(root, "index.html"))) return false;

  await app.register(fastifyStatic, {
    root,
    // Vite fingerprints everything under /assets, so it can be cached forever; index.html never.
    setHeaders: (res, filePath) => {
      res.header(
        "Cache-Control",
        filePath.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
      );
    },
  });

  const isApi = (url: string) => url.startsWith("/api/") || url.startsWith("/auth/");
  app.setNotFoundHandler((req, reply) => {
    if (req.method === "GET" && !isApi(req.url) && !path.extname(req.url.split("?")[0] ?? "")) {
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    }
    return reply.code(404).send({ error: "not_found" });
  });
  return true;
}

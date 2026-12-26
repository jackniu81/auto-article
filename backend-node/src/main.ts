import Fastify from "fastify";
import { ensureDirs, PORT } from "./config.js";
import { registerRoutes } from "./api/routes.js";
import { logInfo } from "./logger.js";

const SCOPE = "article_pipeline";

async function main(): Promise<void> {
  ensureDirs();
  const app = Fastify({ logger: false });
  await registerRoutes(app);
  await app.listen({ port: PORT, host: "127.0.0.1" });
  logInfo(SCOPE, `Article Pipeline (node) listening on http://127.0.0.1:${PORT}`);
}

main().catch((exc) => {
  console.error(exc);
  process.exit(1);
});

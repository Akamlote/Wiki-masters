import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openDatabase } from "./server/db.js";
import { createApiHandler } from "./server/app.js";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

// Minimal .env loader (no dependency): populates process.env from a .env file at the project
// root without ever overwriting variables already set in the real environment.
function loadDotEnv() {
  const envPath = resolve(projectRoot, ".env");
  if (!existsSync(envPath)) return;
  const contents = readFileSync(envPath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = value;
  }
}
loadDotEnv();

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

async function serveStatic(req, res) {
  const requestedPath = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
  const staticRoot = resolve(projectRoot, "dist");
  let filename = resolve(staticRoot, `.${requestedPath}`);
  if (!filename.startsWith(`${staticRoot}${sep}`) && filename !== staticRoot) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(filename) || !statSync(filename).isFile()) {
    filename = resolve(staticRoot, "index.html");
  }
  if (!existsSync(filename)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" }).end("Run npm run build before npm run start.");
    return;
  }
  res.writeHead(200, {
    "Content-Type": contentTypes[extname(filename).toLowerCase()] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Cache-Control": filename.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  createReadStream(filename).pipe(res);
}

function configuredPort() {
  const inlinePort = process.argv.find((argument) => argument.startsWith("--port="))?.slice("--port=".length);
  const index = process.argv.indexOf("--port");
  const port = Number(inlinePort || (index >= 0 ? process.argv[index + 1] : "") || (process.env.WIKI_WONDERS_PORT || ""));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

// DATABASE_URL (PostgreSQL, e.g. Supabase) wins; otherwise a local embedded PostgreSQL (PGlite)
// is stored in WIKI_WONDERS_DATA or data/pglite so the app still runs without any server.
function databaseTarget(dbPath) {
  if (dbPath) return dbPath;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  return resolve(process.env.WIKI_WONDERS_DATA || resolve(projectRoot, "data", "pglite"));
}

export async function startServer({ production = process.argv.includes("--production"), dbPath, port: portOption } = {}) {
  const target = databaseTarget(dbPath);
  const db = await openDatabase(target);
  console.log(db.kind === "postgres"
    ? "Wiki Wonders database: PostgreSQL (DATABASE_URL)"
    : `Wiki Wonders database: local PGlite (${target})`);
  const apiHandler = createApiHandler(db);
  let maintenanceRunning = false;
  const maintenance = setInterval(async () => {
    // With a remote database one pass can take longer than the interval: never overlap.
    if (maintenanceRunning) return;
    maintenanceRunning = true;
    try {
      await apiHandler.maintenance();
    } catch (error) {
      console.error("Wiki Wonders maintenance error:", error);
    } finally {
      maintenanceRunning = false;
    }
  }, 1000);
  maintenance.unref();
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith("/api/")) {
      await apiHandler(req, res);
      return;
    }
    if (production) {
      await serveStatic(req, res);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("API server");
  });

  const port = portOption || configuredPort() || (production ? 5173 : 3001);
  server.listen(port, "127.0.0.1", () => {
    console.log(production
      ? `Wiki Wonders running at http://localhost:${port}/`
      : `Wiki Wonders API listening on http://127.0.0.1:${port}/`);
  });

  function closeServer() {
    clearInterval(maintenance);
    server.close(() => db.close());
  }
  process.once("SIGINT", closeServer);
  process.once("SIGTERM", closeServer);
  return { server, db };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startServer().catch((error) => {
    console.error("Wiki Wonders could not start:", error.message);
    if (process.env.DATABASE_URL) console.error("Check DATABASE_URL in .env (see README, section Supabase).");
    process.exit(1);
  });
}

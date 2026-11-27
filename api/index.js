// Vercel serverless entry point: every /api/* request is rewritten here (see vercel.json).
// The static front-end (vite build → dist) is served by Vercel itself.
import { openDatabase } from "../server/db.js";
import { createApiHandler } from "../server/app.js";

// Throttled because a serverless instance has no long-running timer: expired auctions and
// timed-out battles are settled on incoming requests instead (reads also settle them lazily).
const MAINTENANCE_INTERVAL_MS = 10_000;

let handlerPromise = null;
let lastMaintenance = 0;

function getHandler() {
  if (!handlerPromise) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL n'est pas défini dans les variables d'environnement Vercel.");
    }
    // Reused across requests while the instance stays warm.
    handlerPromise = openDatabase(process.env.DATABASE_URL)
      .then((db) => createApiHandler(db))
      .catch((error) => {
        handlerPromise = null;
        throw error;
      });
  }
  return handlerPromise;
}

export default async function handler(req, res) {
  let apiHandler;
  try {
    apiHandler = await getHandler();
  } catch (error) {
    console.error("Wiki Wonders could not open the database:", error);
    res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "La base de données est indisponible. Réessayez dans un instant." }));
    return;
  }
  if (Date.now() - lastMaintenance > MAINTENANCE_INTERVAL_MS) {
    lastMaintenance = Date.now();
    try {
      await apiHandler.maintenance();
    } catch (error) {
      console.error("Wiki Wonders maintenance error:", error);
    }
  }
  const handled = await apiHandler(req, res);
  if (!handled && !res.headersSent) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Route introuvable." }));
  }
}

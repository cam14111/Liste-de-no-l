import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { MAX_SHARED_GIFTS, readSnapshot } from "./sharing.js";
import { SCHEMA_VERSION, text } from "./model.js";
import { canReserve } from "./preparation.js";

const ROOT = dirname(fileURLToPath(import.meta.url));
const TOKEN = /^[A-Za-z0-9_-]{43}$/u;
const GIFT_ID = /^[A-Za-z0-9_-]{1,100}$/u;
const BODY_LIMIT = 400_000;
const ROOM_AGE = 30 * 24 * 60 * 60 * 1000;
const ROOM_LIMIT = 2000;
const MAX_REQUESTS = 300;
const MAX_CREATIONS = 15;
const newToken = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest();
const validToken = (value) => typeof value === "string" && TOKEN.test(value);

const ASSETS = new Set([
  "index.html", "style.css", "app.js", "model.js", "preparation.js", "views.js", "sharing.js", "manifest.json", "service-worker.js",
  "vendor/space-grotesk-latin.woff2", "vendor/space-grotesk-latin-ext.woff2", "vendor/instrument-serif.woff2", "vendor/instrument-serif-latin-ext.woff2",
  "vendor/icon-192.png", "vendor/icon-512.png", "vendor/brand.webp",
]);
const MIME = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8",
  json: "application/manifest+json", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png", webp: "image/webp",
};
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sameToken(token, stored) {
  return validToken(token) && timingSafeEqual(hash(token), stored);
}

function json(response, status, value) {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function bodyJson(request) {
  if (request.headers["sec-fetch-site"] === "cross-site"
    || request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    throw new RequestError(415, "Envoyez une requête JSON depuis Atelier Noël.");
  }
  if (Number(request.headers["content-length"]) > BODY_LIMIT) throw new RequestError(413, "Liste trop volumineuse.");
  const chunks = [];
  let length = 0;
  let oversized = false;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > BODY_LIMIT) oversized = true;
    if (!oversized) chunks.push(chunk);
  }
  if (oversized) throw new RequestError(413, "Liste trop volumineuse.");
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new RequestError(400, "Requête JSON invalide.");
  }
}

function authorize(request, room) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.authorization ?? "");
  if (!match) throw new RequestError(404, "Ce lien est invalide, fermé ou expiré.");
  if (sameToken(match[1], room.owner_hash)) return "owner";
  if (sameToken(match[1], room.guest_hash)) return "guest";
  throw new RequestError(404, "Ce lien est invalide, fermé ou expiré.");
}

function guestKey(request, body) {
  const key = request.headers["x-atelier-guest"] ?? body?.guestKey;
  return validToken(key) ? hash(key) : null;
}

function routeRoom(pathname) {
  return /^\/api\/reservations\/([A-Za-z0-9_-]{43})(?:\/gifts\/([A-Za-z0-9_-]{1,100}))?$/u.exec(pathname);
}

function reservationStore(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, owner_hash BLOB NOT NULL, guest_hash BLOB NOT NULL,
      expires INTEGER NOT NULL, snapshot TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS room_expiry ON rooms(expires);
    CREATE TABLE IF NOT EXISTS reservations (
      room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
      gift_id TEXT NOT NULL, guest_hash BLOB NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (room_id, gift_id)
    );
  `);
  const cleanup = db.prepare("DELETE FROM rooms WHERE expires <= ?");
  const create = db.prepare(`
    INSERT INTO rooms (id, owner_hash, guest_hash, expires, snapshot)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM rooms) < ?
  `);
  const get = db.prepare("SELECT * FROM rooms WHERE id = ? AND expires > ?");
  const getBookings = db.prepare("SELECT gift_id, guest_hash, name FROM reservations WHERE room_id = ?");
  const remove = db.prepare("DELETE FROM rooms WHERE id = ?");
  const reserve = db.prepare(`
    INSERT OR IGNORE INTO reservations (room_id, gift_id, guest_hash, name)
    SELECT id, ?, ?, ? FROM rooms WHERE id = ? AND expires > ?
  `);
  const cancel = db.prepare("DELETE FROM reservations WHERE room_id = ? AND gift_id = ? AND guest_hash = ?");
  const cancelAsOwner = db.prepare("DELETE FROM reservations WHERE room_id = ? AND gift_id = ?");
  return { cleanup, create, get, getBookings, remove, reserve, cancel, cancelAsOwner };
}

function serializeRoom(store, room, role, key) {
  return {
    ...readSnapshot(JSON.parse(room.snapshot), MAX_SHARED_GIFTS),
    v: SCHEMA_VERSION,
    expires: room.expires,
    reservations: store.getBookings.all(room.id).map(entry => ({
      giftId: entry.gift_id,
      mine: Boolean(key && timingSafeEqual(key, entry.guest_hash)),
      ...(role === "owner" ? { name: entry.name } : {}),
    })),
  };
}

async function reservationRoutes(request, pathname, store) {
  const now = Date.now();
  if (request.method === "GET" && pathname === "/api/reservations") return [200, { available: true }];
  if (request.method === "POST" && pathname === "/api/reservations") {
    const raw = await bodyJson(request);
    let snapshot;
    try {
      snapshot = readSnapshot(raw, MAX_SHARED_GIFTS);
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const { gifts, title } = snapshot;
    const publishable = { v: SCHEMA_VERSION, title, gifts: gifts.map(({ createdAt, updatedAt, ...gift }) => gift) };
    const id = newToken();
    const owner = newToken();
    const guest = newToken();
    const expires = now + ROOM_AGE;
    store.cleanup.run(now);
    const created = store.create.run(id, hash(owner), hash(guest), expires, JSON.stringify(publishable), ROOM_LIMIT);
    if (!created.changes) throw new RequestError(503, "Le serveur de réservation est plein.");
    return [201, { id, owner, guest, expires }];
  }

  const matched = routeRoom(pathname);
  if (!matched) throw new RequestError(404, "Ressource introuvable.");
  const [, id, giftId] = matched;
  const room = store.get.get(id, now);
  if (!room) throw new RequestError(404, "Ce lien est invalide, fermé ou expiré.");
  const role = authorize(request, room);
  if (!giftId && request.method === "GET") return [200, serializeRoom(store, room, role, guestKey(request))];
  if (!giftId && request.method === "DELETE" && role === "owner") {
    store.remove.run(id);
    return [200, { closed: true }];
  }
  if (giftId && GIFT_ID.test(giftId) && ["POST", "DELETE"].includes(request.method)) {
    const gift = readSnapshot(JSON.parse(room.snapshot), MAX_SHARED_GIFTS).gifts.find(item => item.id === giftId);
    if (!gift) throw new RequestError(404, "Cadeau introuvable.");
    if (role === "owner" && request.method === "DELETE") {
      store.cancelAsOwner.run(id, giftId);
      return [200, serializeRoom(store, room, role, null)];
    }
    if (role === "guest") {
      if (request.method === "DELETE") {
        const key = guestKey(request);
        if (!key || !store.cancel.run(id, giftId, key).changes) {
          throw new RequestError(409, "Cette réservation a déjà changé.");
        }
        return [200, serializeRoom(store, room, role, key)];
      }
      if (!canReserve(gift)) throw new RequestError(409, "Ce cadeau ne peut pas être réservé.");
      const body = await bodyJson(request);
      const key = guestKey(request, body);
      const name = text(body.name, 60);
      if (!key || !name) throw new RequestError(400, "Indiquez votre prénom pour réserver.");
      if (!store.reserve.run(giftId, key, name, id, Date.now()).changes) {
        const existing = store.getBookings.all(id).find(entry => entry.gift_id === giftId);
        if (!existing || !timingSafeEqual(key, existing.guest_hash)) {
          throw new RequestError(409, "Ce cadeau vient d’être réservé ou le lien a expiré.");
        }
      }
      return [200, serializeRoom(store, room, role, key)];
    }
  }
  throw new RequestError(405, "Cette action n’est pas disponible.");
}

async function staticFile(request, response, pathname) {
  const asset = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!["GET", "HEAD"].includes(request.method)) throw new RequestError(405, "Méthode non autorisée.");
  if (!ASSETS.has(asset) && !/^vendor\/icons\/[a-z\d-]+\.svg$/u.test(asset)) throw new RequestError(404, "Page introuvable.");
  const file = join(ROOT, asset);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new RequestError(404, "Fichier introuvable.");
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": MIME[asset.split(".").at(-1)],
    "Content-Length": info.size,
    "Cache-Control": "no-cache",
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(file).on("error", () => response.destroy()).pipe(response);
}

export async function makeServer({ database = resolve(process.env.ATELIER_DATA_DIR || ".atelier-data", "reservations.sqlite") } = {}) {
  if (database !== ":memory:") await mkdir(dirname(database), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(database);
  const store = reservationStore(db);
  const clients = new Map();
  const prune = setInterval(() => {
    clients.clear();
    store.cleanup.run(Date.now());
  }, 60_000).unref();
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      const { pathname } = new URL(request.url, "http://localhost");
      if (!pathname.startsWith("/api/")) {
        await staticFile(request, response, pathname);
        return;
      }
      const client = request.socket.remoteAddress;
      const activity = clients.get(client) ?? { requests: 0, creations: 0 };
      clients.set(client, activity);
      activity.requests += 1;
      if (pathname === "/api/reservations" && request.method === "POST") activity.creations += 1;
      if (activity.requests > MAX_REQUESTS || activity.creations > MAX_CREATIONS) {
        throw new RequestError(429, "Trop de requêtes. Réessayez dans une minute.");
      }
      const [status, value] = await reservationRoutes(request, pathname, store);
      json(response, status, value);
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (!error.status) console.error("Atelier Noël request failed", error.message);
      json(response, error.status ?? 500, { error: error.status ? error.message : "Erreur temporaire du serveur." });
    }
  });
  server.once("close", () => {
    clearInterval(prune);
    db.close();
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = (name) => {
    const index = process.argv.indexOf(`--${name}`);
    return index > 0 ? process.argv[index + 1] : undefined;
  };
  const host = option("host") || process.env.HOST || "127.0.0.1";
  const port = Number(option("port") || process.env.PORT || 3000);
  const server = await makeServer();
  server.listen(port, host, () => console.log(`Atelier Noël · http://${host}:${server.address().port}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
}

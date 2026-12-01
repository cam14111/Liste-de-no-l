import { normalizeGift, SCHEMA_VERSION, text } from "./model.js";
import { canTrackDelivery } from "./preparation.js";

export const MAX_SHARED_GIFTS = 150;
const MAX_LINK_LENGTH = 30_000;
const MAX_SNAPSHOT_BYTES = 400_000;

export function makeSnapshot(occasion, ids, { prices = false, notes = false } = {}) {
  const selected = new Set(ids);
  return {
    v: SCHEMA_VERSION,
    title: occasion.title,
    gifts: occasion.gifts.filter(gift => selected.has(gift.id)).map(gift => ({
      id: gift.id,
      giftName: gift.giftName,
      recipient: gift.recipient,
      location: gift.location,
      purchaseStatus: gift.purchaseStatus,
      isIdea: gift.isIdea,
      acquisitionStatus: gift.acquisitionStatus,
      acquisitionRoute: gift.acquisitionRoute,
      wrapStatus: gift.wrapStatus,
      eta: canTrackDelivery(gift) ? gift.eta : "",
      link: gift.link,
      ...(prices && gift.purchaseStatus !== "not_needed" ? { planned: gift.planned, actual: gift.actual } : {}),
      ...(notes ? { notes: gift.notes } : {}),
    })),
  };
}

export function readSnapshot(raw, limit = 1000) {
  if (!raw || ![1, 3, SCHEMA_VERSION].includes(raw.v) || !Array.isArray(raw.gifts) || !raw.gifts.length || raw.gifts.length > limit) {
    throw new Error("Cette liste partagée est invalide ou trop volumineuse.");
  }
  const ids = new Set();
  const gifts = raw.gifts.map(item => {
    const gift = normalizeGift(item);
    if (!gift || ids.has(gift.id)) throw new Error("Un cadeau du lien est invalide ou en double.");
    ids.add(gift.id);
    return gift;
  });
  return { title: text(raw.title, 80) || "Liste partagée", gifts };
}

function toBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

function fromBase64(encoded) {
  if (!/^[\w-]+$/u.test(encoded)) throw new Error("Lien de partage invalide.");
  return Uint8Array.from(atob(encoded.replace(/-/gu, "+").replace(/_/gu, "/")), char => char.charCodeAt(0));
}

async function readStream(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new Error("Cette liste partagée est trop volumineuse.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function encodeSnapshot(snapshot) {
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  if (bytes.length > MAX_SNAPSHOT_BYTES) throw new Error("Sélectionnez moins de cadeaux pour créer un lien.");
  let encoded = "0." + toBase64(bytes);
  if (typeof CompressionStream === "function") {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      encoded = "1." + toBase64(await readStream(stream, MAX_SNAPSHOT_BYTES));
    } catch {
      // Older browsers can still exchange the uncompressed format.
    }
  }
  if (encoded.length > MAX_LINK_LENGTH) throw new Error("Ce lien est trop long. Sélectionnez moins de cadeaux.");
  return encoded;
}

export async function decodeSnapshot(value) {
  if (value.length > MAX_LINK_LENGTH) throw new Error("Ce lien de partage est trop long.");
  const match = /^([01])\.(.+)$/u.exec(value);
  if (!match) throw new Error("Lien de partage invalide.");
  let bytes = fromBase64(match[2]);
  if (match[1] === "1") {
    if (typeof DecompressionStream !== "function") throw new Error("Ce navigateur ne peut pas ouvrir ce lien compressé.");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    bytes = await readStream(stream, MAX_SNAPSHOT_BYTES);
  }
  return readSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
}

export function snapshotText(snapshot, formatMoney) {
  const lines = [snapshot.title];
  for (const gift of snapshot.gifts) {
    const price = gift.actual ?? gift.planned;
    lines.push(`• ${gift.recipient} — ${gift.giftName}${price == null ? "" : ` (${formatMoney(price)})`}`);
    if (gift.notes) lines.push(`  ${gift.notes}`);
    if (gift.link) lines.push(`  ${gift.link}`);
  }
  return lines.join("\n");
}

export function shareUrl(kind, value, base = window.location.href) {
  const url = new URL(base);
  url.hash = `${kind}=${value}`;
  return url.href;
}

function apiPath(path) {
  return new URL(`./api/${path}`, document.baseURI);
}

export async function reservationApi(path, { method = "GET", token, guestKey, body, signal } = {}) {
  let response;
  try {
    response = await fetch(apiPath(path), {
      method,
      signal,
      cache: "no-store",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(guestKey ? { "X-Atelier-Guest": guestKey } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("Connexion indisponible. Réessayez en ligne.");
  }
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("La réservation en direct nécessite le serveur Atelier Noël.");
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "La réservation est temporairement indisponible.");
    error.status = response.status;
    throw error;
  }
  return data;
}

export function parseRoomLink(value) {
  const match = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/u.exec(value);
  return match ? { id: match[1], guest: match[2] } : null;
}

export const randomGuestKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

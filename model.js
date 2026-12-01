import { ACQUISITION_LABELS, PURCHASE_LABELS, ROUTE_LABELS, WRAP_LABELS, normalizePreparation, stageOf } from "./preparation.js";
export { STAGES, stageOf, advanceGift } from "./preparation.js";

export const STORAGE_KEY = "atelier-noel-v4";
export const PREVIOUS_KEY = "atelier-noel-v3";
export const LEGACY_KEY = "xmas-gifts-v1";
export const LEGACY_META = "xmas-gifts-meta-v1";
export const SCHEMA_VERSION = 4;
export const BACKUP_VERSIONS = [3, SCHEMA_VERSION];

export const THEMES = {
  noel: { label: "Noël", emoji: "🎄" },
  valentine: { label: "Saint-Valentin", emoji: "💘" },
  birthday: { label: "Anniversaire", emoji: "🎂" },
  meeting_anniversary: { label: "Anniversaire de rencontre", emoji: "✨" },
  wedding_anniversary: { label: "Anniversaire de mariage", emoji: "💍" },
  neutral: { label: "Neutre", emoji: "🗓️" },
};

export const fold = (value) => String(value ?? "").normalize("NFD")
  .replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
export const text = (value, limit = 120) => typeof value === "string" ? value.trim().slice(0, limit) : "";
export const isoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value ? value : "";
export const today = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const uid = () => globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2, minimumFractionDigits: 2, trailingZeroDisplay: "stripIfInteger" });
const calendar = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
export const formatMoney = (cents) => euro.format(cents / 100);
const datedCalendar = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDate = (value, { withYear = false } = {}) => (withYear ? datedCalendar : calendar).format(new Date(value));

export function readMoney(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  let amount = String(value).replace(/[\s€]/gu, "");
  if (amount.includes(",") && amount.includes(".")) {
    amount = amount.lastIndexOf(",") > amount.lastIndexOf(".")
      ? amount.replaceAll(".", "").replace(",", ".")
      : amount.replaceAll(",", "");
  } else {
    amount = amount.replace(",", ".");
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) return null;
  const cents = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(cents) && cents <= 100_000_000 ? cents : null;
}

function safeCents(value) {
  return Number.isInteger(value) && value >= 0 && value <= 100_000_000 ? value : null;
}

export function safeUrl(value) {
  try {
    const url = new URL(text(value, 2048));
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

const ID = /^[A-Za-z0-9_-]{1,100}$/u;
const normalizeId = (value) => ID.test(value ?? "") && typeof value === "string" ? value : uid();
const normalizedTimestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : new Date().toISOString();
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const array = (value) => Array.isArray(value) ? value : [];
const field = (value, fallback) => value === undefined ? fallback : safeCents(value);
const nameOrder = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });

export function uniqueNames(values) {
  const names = new Map();
  for (const raw of values) {
    const name = text(raw, 80);
    if (name && !names.has(fold(name))) names.set(fold(name), name);
  }
  return [...names.values()].sort(nameOrder);
}

export function normalizeGift(gift) {
  if (!isObject(gift)) return null;
  const giftName = text(gift.giftName);
  const recipient = text(gift.recipient, 80);
  if (!giftName || !recipient) return null;
  const preparation = normalizePreparation(gift);
  const legacyPrice = readMoney(gift.price);
  return {
    id: normalizeId(gift.id),
    giftName,
    recipient,
    location: text(gift.location, 80),
    planned: field(gift.planned, legacyPrice),
    actual: field(gift.actual, preparation.purchaseStatus === "bought" ? legacyPrice : null),
    ...preparation,
    eta: isoDate(gift.eta),
    link: safeUrl(gift.link),
    notes: text(gift.notes, 2000),
    createdAt: normalizedTimestamp(gift.createdAt),
    updatedAt: normalizedTimestamp(gift.updatedAt),
  };
}

function uniqueGifts(values) {
  const ids = new Set();
  return array(values).map(normalizeGift).filter(Boolean).map(gift => {
    if (ids.has(gift.id)) gift.id = uid();
    ids.add(gift.id);
    return gift;
  });
}

function normalizeRoom(room) {
  if (!isObject(room)) return null;
  const token = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
  return token(room.id) && token(room.guest) && token(room.owner) && Number.isFinite(room.expires)
    ? { id: room.id, guest: room.guest, owner: room.owner, expires: room.expires }
    : null;
}

export function normalizeOccasion(raw) {
  if (!isObject(raw) || !text(raw.title, 80)) return null;
  const gifts = uniqueGifts(raw.gifts);
  const people = uniqueNames([...array(raw.people), ...gifts.map(gift => gift.recipient)]);
  const budgets = [];
  for (const person of people) {
    const budget = array(raw.budgets).find(entry => entry && fold(entry.person) === fold(person));
    const cents = safeCents(budget?.cents);
    if (cents !== null) budgets.push({ person, cents });
  }
  return {
    id: normalizeId(raw.id),
    title: text(raw.title, 80),
    date: isoDate(raw.date),
    theme: Object.hasOwn(THEMES, raw.theme) ? raw.theme : "noel",
    archived: raw.archived === true,
    gifts,
    people,
    locations: uniqueNames([...array(raw.locations), ...gifts.map(gift => gift.location)]),
    budgets,
    room: normalizeRoom(raw.room),
  };
}

export function newOccasion(values = {}) {
  const year = new Date().getFullYear();
  return normalizeOccasion({
    id: uid(), title: `Noël ${year}`, date: `${year}-12-25`, theme: "noel", ...values,
  });
}

export function normalizeState(raw) {
  if (!isObject(raw) || !BACKUP_VERSIONS.includes(raw.schemaVersion) || !Array.isArray(raw.occasions)) return null;
  const ids = new Set();
  const occasions = raw.occasions.map(normalizeOccasion).filter(Boolean).filter(occasion => {
    if (ids.has(occasion.id)) return false;
    ids.add(occasion.id);
    return true;
  });
  if (!occasions.length) return null;
  const active = occasions.find(occasion => occasion.id === raw.activeId) ?? occasions.find(occasion => !occasion.archived) ?? occasions[0];
  return { schemaVersion: SCHEMA_VERSION, activeId: active.id, occasions };
}

export function migrateLegacy(gifts, meta = {}, theme = "noel") {
  const occasion = newOccasion({
    gifts, people: meta?.recipients, locations: meta?.locations, theme,
  });
  return { schemaVersion: SCHEMA_VERSION, activeId: occasion.id, occasions: [occasion] };
}

export function totals(gifts) {
  let planned = 0;
  let actual = 0;
  let projected = 0;
  let missing = 0;
  let ready = 0;
  for (const gift of gifts) {
    if (stageOf(gift)[0] === "ready") ready += 1;
    if (gift.purchaseStatus === "not_needed") continue;
    const bought = gift.purchaseStatus === "bought";
    planned += gift.planned ?? 0;
    if (bought) {
      actual += gift.actual ?? 0;
      if (gift.actual === null) missing += 1;
    }
    projected += (bought ? gift.actual ?? gift.planned : gift.planned) ?? 0;
  }
  return { planned, actual, projected, missing, ready };
}

export function personBudget(occasion, person) {
  return occasion.budgets.find(budget => fold(budget.person) === fold(person))?.cents ?? null;
}

export function giftsFor(occasion, person) {
  return occasion.gifts.filter(gift => fold(gift.recipient) === fold(person));
}

function giftKey(gift, includeLocation = true) {
  return JSON.stringify([fold(gift.recipient), fold(gift.giftName), includeLocation ? fold(gift.location) : ""]);
}

export function duplicateOf(gifts, gift) {
  return gifts.find(existing => existing.id !== gift.id && giftKey(existing, false) === giftKey(gift, false));
}

export function mergeGifts(occasion, incoming) {
  const keys = new Set(occasion.gifts.map(gift => giftKey(gift)));
  const ids = new Set(occasion.gifts.map(gift => gift.id));
  let added = 0;
  let skipped = 0;
  for (const raw of incoming) {
    const gift = normalizeGift(raw);
    if (!gift || keys.has(giftKey(gift)) || ids.has(gift.id)) {
      skipped += 1;
      continue;
    }
    keys.add(giftKey(gift));
    ids.add(gift.id);
    occasion.gifts.push(gift);
    added += 1;
  }
  occasion.people = uniqueNames([...occasion.people, ...occasion.gifts.map(gift => gift.recipient)]);
  occasion.locations = uniqueNames([...occasion.locations, ...occasion.gifts.map(gift => gift.location)]);
  return { added, skipped };
}

export function mergeBackup(state, raw) {
  if (BACKUP_VERSIONS.includes(raw?.schemaVersion) && Array.isArray(raw.occasions)) {
    const defaults = newOccasion();
    const [initial] = state.occasions;
    const placeholder = state.occasions.length === 1 && initial.title === defaults.title && initial.date === defaults.date
      && initial.theme === defaults.theme && !initial.archived && !initial.gifts.length && !initial.people.length && !initial.locations.length;
    let firstImportedId = "";
    let count = 0;
    let added = 0;
    let skipped = 0;
    for (const candidate of raw.occasions) {
      const incoming = normalizeOccasion({ ...candidate, room: null });
      if (!incoming) continue;
      firstImportedId ||= incoming.id;
      const existing = state.occasions.find(occasion => occasion.id === incoming.id);
      if (existing) {
        const result = mergeGifts(existing, incoming.gifts);
        added += result.added;
        skipped += result.skipped;
        existing.people = uniqueNames([...existing.people, ...incoming.people]);
        existing.locations = uniqueNames([...existing.locations, ...incoming.locations]);
        for (const budget of incoming.budgets) {
          if (personBudget(existing, budget.person) === null) existing.budgets.push(budget);
        }
      } else {
        state.occasions.push(incoming);
        added += incoming.gifts.length;
        count += 1;
      }
    }
    if (!firstImportedId) throw new Error("Cette sauvegarde ne contient aucune occasion valide.");
    if (placeholder && count) {
      state.occasions = state.occasions.filter(occasion => occasion.id !== initial.id
        || occasion.gifts.length || occasion.people.length || occasion.locations.length);
      state.activeId = state.occasions.find(occasion => occasion.id === raw.activeId)?.id ?? firstImportedId;
    }
    return { added, skipped, count };
  }
  const gifts = Array.isArray(raw) ? raw : raw?.gifts;
  if (!Array.isArray(gifts)) throw new Error("Aucun cadeau trouvé dans ce fichier.");
  const current = state.occasions.find(occasion => occasion.id === state.activeId);
  current.people = uniqueNames([...current.people, ...array(raw?.recipients)]);
  current.locations = uniqueNames([...current.locations, ...array(raw?.locations)]);
  return { ...mergeGifts(current, gifts), count: 0 };
}

export function backupData(state) {
  return {
    ...state,
    app: "atelier-noel",
    exportedAt: new Date().toISOString(),
    occasions: state.occasions.map(({ room, ...occasion }) => occasion),
  };
}

function delimitedRows(input, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === '"') {
      if (quoted && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (quoted || !cell) {
        quoted = !quoted;
      } else {
        cell += char;
      }
    } else if (!quoted && char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (!quoted && (char === "\r" || char === "\n")) {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("Guillemets non fermés dans le fichier.");
  if (row.length || cell) rows.push([...row, cell]);
  return rows;
}

const csvStatus = (labels, aliases = {}) => new Map([
  ...Object.entries(labels).flatMap(([key, label]) => [[key, key], [fold(label), key]]),
  ...Object.entries(aliases),
]);
const CSV_PURCHASE = csvStatus(PURCHASE_LABELS, { oui: "bought", yes: "bought", true: "bought", 1: "bought", idee: "idea" });
const CSV_ACQUISITION = csvStatus(ACQUISITION_LABELS, {
  transit: "in_transit", "en transit": "in_transit", "en livraison": "in_transit", livre: "home_delivered", delivered: "home_delivered",
  recu: "home_delivered", na: "store", "n/a": "store", "aucun besoin": "store", "sans livraison": "store",
  "livre en point relais": "relay_waiting",
});
const CSV_ROUTE = csvStatus(ROUTE_LABELS);
const CSV_WRAP = csvStatus(WRAP_LABELS, { oui: "wrapped", yes: "wrapped", true: "wrapped", 1: "wrapped" });

export function parseDelimited(input) {
  const cleaned = input.trim().replace(/^\uFEFF/u, "");
  const header = cleaned.split(/\r?\n/u, 1)[0].replace(/"(?:""|[^"])*"/gu, "");
  const delimiter = ["\t", ";", ","].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  const rows = delimitedRows(cleaned, delimiter);
  if (rows.length < 2) throw new Error("Le fichier ne contient aucune ligne de cadeau.");
  return rows.slice(1).filter(row => row.some(cell => cell.trim())).map(row => {
    const [recipient, location, giftName, price, purchase, delivery, wrap, eta, route] = row;
    const purchaseStatus = CSV_PURCHASE.get(fold(purchase)) ?? "to_buy";
    const acquisitionStatus = CSV_ACQUISITION.get(fold(delivery));
    const acquisitionRoute = CSV_ROUTE.get(fold(route));
    const wrapStatus = CSV_WRAP.get(fold(wrap)) ?? "not_wrapped";
    return {
      recipient, location, giftName, price, purchaseStatus, wrapStatus, eta, acquisitionRoute,
      ...(acquisitionStatus ? { acquisitionStatus } : {}),
      ...(purchaseStatus === "bought" && wrapStatus === "wrapped" && ["ordered", "in_transit", "relay_waiting"].includes(acquisitionStatus)
        ? { wrapStatus: "pre_wrapped" } : {}),
    };
  });
}

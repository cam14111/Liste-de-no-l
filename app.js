import {
  STORAGE_KEY, PREVIOUS_KEY, LEGACY_KEY, LEGACY_META, BACKUP_VERSIONS, THEMES, backupData, duplicateOf, fold, formatDate,
  formatMoney, isoDate, mergeBackup, mergeGifts, migrateLegacy, newOccasion, normalizeGift,
  normalizeState, parseDelimited, readMoney, safeUrl, text, today, uid, uniqueNames,
} from "./model.js";
import {
  PURCHASE_LABELS, ACQUISITION_LABELS, ROUTE_LABELS, advanceGift, canTrackDelivery,
  currentStatus, nextStep, normalizePreparation, stageOf, wrapOptions,
} from "./preparation.js";
import {
  decodeSnapshot, encodeSnapshot, makeSnapshot, parseRoomLink, randomGuestKey,
  reservationApi, shareUrl, snapshotText, MAX_SHARED_GIFTS,
} from "./sharing.js";
import {
  emptyState, giftRows, giftProgressMarkup, html, icon, progressLine, renderBoard, renderBudget, renderGiftDetails,
  renderList, renderPeople,
} from "./views.js";

const $ = (selector, root = document) => root.querySelector(selector);
const dialog = $("#dialog");
const content = $("#view-content");
const dialogContent = $("#dialog-content");
const defaultFilters = () => ({ filter: "buy", query: "", person: "", location: "", sort: "default", more: false });
const preferences = { view: "list", selected: "", filters: defaultFilters() };
let storageProblem = "";
let storageDirty = false;
let state = loadState();
let shared = null;
let shareSelection = null;
let toastTimer;
let toastAction;
let dialogReturnFocus;
let pollTimer;
let roomGeneration = 0;
const guestKeys = new Map();

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    storageProblem = "Le navigateur bloque le stockage local. Les changements restent en mémoire.";
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    storageProblem = "Le navigateur n’a pas pu enregistrer vos changements. Exportez une sauvegarde pour les conserver.";
    return false;
  }
}

function fromJson(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function preserveLocalData(key, raw) {
  if (raw && writeStorage(`${key}-recovery-${Date.now()}`, raw)) {
    storageProblem = "Une copie des données illisibles a été gardée dans le stockage de ce navigateur.";
  }
}

function loadState() {
  const current = readStorage(STORAGE_KEY);
  const key = current === null ? PREVIOUS_KEY : STORAGE_KEY;
  const saved = current ?? readStorage(PREVIOUS_KEY);
  const parsed = fromJson(saved);
  const normalized = normalizeState(parsed);
  if (normalized) {
    const rawCount = parsed.occasions.reduce((count, item) => count + (Array.isArray(item?.gifts) ? item.gifts.length : 0), 0);
    const validCount = normalized.occasions.reduce((count, item) => count + item.gifts.length, 0);
    if (parsed.occasions.length !== normalized.occasions.length || rawCount !== validCount) preserveLocalData(key, saved);
    if (key === PREVIOUS_KEY) storageDirty = !writeStorage(STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  }
  if (saved) preserveLocalData(key, saved);
  const legacyRaw = readStorage(LEGACY_KEY);
  const legacy = fromJson(legacyRaw);
  if (legacyRaw && !Array.isArray(legacy)) preserveLocalData(LEGACY_KEY, legacyRaw);
  const initial = migrateLegacy(Array.isArray(legacy) ? legacy : [], fromJson(readStorage(LEGACY_META)), readStorage("appThemeId"));
  storageDirty = !writeStorage(STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function localOccasion(source = state, id = source.activeId) {
  return source.occasions.find(occasion => occasion.id === id);
}

function activeOccasion() {
  if (!shared) return localOccasion();
  const gifts = shared.gifts ?? [];
  return {
    id: "shared", title: shared.title || "Liste partagée", theme: localOccasion().theme, gifts,
    people: uniqueNames(gifts.map(gift => gift.recipient)), locations: uniqueNames(gifts.map(gift => gift.location)), budgets: [],
  };
}

async function commit(change) {
  const apply = () => {
    const latest = storageDirty ? state : normalizeState(fromJson(readStorage(STORAGE_KEY))) ?? state;
    const updated = structuredClone(latest);
    const result = change(updated);
    if (result === false) {
      state = latest;
      render();
      return false;
    }
    const saved = writeStorage(STORAGE_KEY, JSON.stringify(updated));
    if (saved && storageDirty) storageProblem = "";
    storageDirty = !saved;
    state = updated;
    render();
    return result ?? true;
  };
  return navigator.locks?.request ? navigator.locks.request(STORAGE_KEY, apply) : apply();
}

function resetView() {
  preferences.view = "list";
  preferences.selected = "";
  preferences.filters = defaultFilters();
}

function selectedGifts(occasion) {
  const { filter, query, person, location, sort } = preferences.filters;
  const needle = fold(query);
  const gifts = occasion.gifts.filter(gift => {
    const stage = stageOf(gift)[0];
    const matchesStage = filter === "all" || filter === "idea" && gift.isIdea
      || filter === stage && (filter !== "buy" || !gift.isIdea);
    return matchesStage && (!person || fold(gift.recipient) === fold(person)) && (!location || fold(gift.location) === fold(location))
      && (!needle || [gift.giftName, gift.recipient, gift.location, gift.notes].some(value => fold(value).includes(needle)));
  });
  const locale = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });
  if (sort === "name") return gifts.sort((a, b) => locale(a.recipient, b.recipient));
  if (sort === "shop") return gifts.sort((a, b) => locale(a.location, b.location));
  if (sort === "price") return gifts.sort((a, b) => (b.actual ?? b.planned ?? -1) - (a.actual ?? a.planned ?? -1));
  if (sort === "delivery") {
    const expected = gift => (canTrackDelivery(gift) && gift.eta) || "9999-12-31";
    return gifts.sort((a, b) => locale(expected(a), expected(b)));
  }
  return gifts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function render() {
  const occasion = activeOccasion();
  const readOnly = Boolean(shared || occasion.archived);
  const view = shared ? "list" : preferences.view;
  const page = document.documentElement;
  page.dataset.theme = occasion.theme;
  const decorated = occasion.theme !== "neutral";
  $("#brand-mark").hidden = decorated;
  $("#brand-decoration").hidden = !decorated;
  $("#brand-decoration").textContent = THEMES[occasion.theme].emoji;
  $("#header-theme").hidden = readOnly;
  for (const card of dialogContent.querySelectorAll('[data-action="select-theme"]')) {
    card.setAttribute("aria-pressed", String(card.dataset.theme === occasion.theme));
  }
  page.dataset.view = view;
  page.dataset.shared = String(Boolean(shared));
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(page).getPropertyValue("--canvas").trim();
  document.title = `${occasion.title} — Atelier Noël`;
  $("#occasion-title").textContent = occasion.title;
  $("#intro-progress").innerHTML = shared && !shared.gifts ? "" : progressLine(occasion.gifts);
  $("#storage-warning").hidden = !storageProblem;
  $("#storage-warning").textContent = storageProblem;
  $("#main-nav").hidden = Boolean(shared);
  $("#header-menu").hidden = Boolean(shared);
  $("#header-share").hidden = Boolean(shared || !occasion.gifts.length);
  $("#desktop-add").hidden = readOnly;
  $("#mobile-add").hidden = readOnly;
  $("#leave-shared").hidden = !shared;
  $("#view-switcher").hidden = Boolean(shared || view === "budget");
  for (const button of document.querySelectorAll("[data-view-target]")) {
    const active = button.dataset.viewTarget === view || button.closest("#main-nav") && button.dataset.viewTarget === "list" && view !== "budget";
    if (button.closest("#main-nav")) {
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    } else button.setAttribute("aria-pressed", String(Boolean(active)));
  }

  $("#mode-notice").innerHTML = shared ? sharedNotice() : occasion.archived
    ? `<div class="notice">${icon("archive")}<span>Occasion archivée</span><button type="button" class="button button-outline" data-action="restore-occasion">Restaurer</button></div>`
    : "";
  if (shared) {
    content.innerHTML = shared.loading ? '<p class="inline-empty" role="status">Ouverture de la liste…</p>'
      : shared.error && !shared.gifts ? emptyState("Liste indisponible", html(shared.error),
        shared.kind === "live" ? '<button type="button" class="button button-outline" data-action="refresh-room">Réessayer</button>' : "")
        : giftRows(occasion.gifts, { readOnly: true, reservations: shared.kind === "live" ? shared.reservations : null });
  } else if (view === "people") {
    preferences.selected = occasion.people.find(person => fold(person) === fold(preferences.selected)) ?? occasion.people[0] ?? "";
    content.innerHTML = renderPeople(occasion, preferences.selected, readOnly);
  } else if (view === "board") {
    content.innerHTML = renderBoard(occasion, readOnly);
  } else if (view === "budget") {
    content.innerHTML = renderBudget(occasion, readOnly);
  } else {
    content.innerHTML = renderList(occasion, selectedGifts(occasion), preferences.filters, readOnly);
  }
}

function renderSearchResults() {
  const occasion = activeOccasion();
  const template = document.createElement("template");
  template.innerHTML = renderList(occasion, selectedGifts(occasion), preferences.filters, occasion.archived);
  $("#gift-results").replaceChildren(...$("#gift-results", template.content).childNodes);
}

function sharedNotice() {
  if (shared.kind === "snapshot" && shared.gifts) {
    return `<div class="notice">${icon("share")}<span>Liste partagée · Lecture seule</span><button type="button" class="button button-outline" data-action="import-shared">Ajouter à mon carnet</button></div>`;
  }
  if (shared.kind === "live" && shared.gifts) {
    return `<div class="notice">${icon("gift")}<span>${shared.error ? html(shared.error) : "Réservez un cadeau pour éviter les doublons."}</span><button type="button" class="button button-outline" data-action="refresh-room">Actualiser</button></div>`;
  }
  return "";
}

function toast(message, action) {
  clearTimeout(toastTimer);
  toastAction = action;
  $("#toast").hidden = false;
  $("#toast-message").textContent = message;
  $("#toast-action").hidden = !action;
  if (action) $("#toast-action").textContent = action.label || "Annuler";
  toastTimer = setTimeout(hideToast, action ? 9500 : 5200);
}

function hideToast() {
  clearTimeout(toastTimer);
  $("#toast").hidden = true;
  toastAction = null;
}

function showDialog(title, body) {
  const alreadyOpen = dialog.open;
  if (!alreadyOpen) dialogReturnFocus = document.activeElement;
  $("#dialog-title").textContent = title;
  dialogContent.innerHTML = body + '<p class="form-error" id="dialog-error" role="alert" hidden></p>';
  if (!alreadyOpen) dialog.showModal();
  const focus = $("[autofocus]", dialogContent) ?? $("#dialog-title");
  if (focus.id === "dialog-title") focus.tabIndex = -1;
  focus.focus();
}

function closeDialog() {
  if (dialog.open) dialog.close();
}

dialog.addEventListener("close", () => {
  shareSelection = null;
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
  else if (!dialog.open) $("#main").focus();
});
dialog.addEventListener("click", event => {
  if (event.target === dialog) closeDialog();
});

function changeView(view) {
  if (shared) return;
  preferences.view = view;
  render();
  window.scrollTo({ top: 0 });
  $("#main").scrollTop = 0;
  if (document.activeElement === document.body) $("#main").focus({ preventScroll: true });
}

function fieldMoney(cents) {
  return cents === null || cents === undefined ? "" : (cents / 100).toLocaleString("fr-FR", { useGrouping: false, maximumFractionDigits: 2 });
}

function currencyInput(name, label, value, placeholder = "0,00") {
  return `<label class="field">${label}<span class="currency-field"><input name="${name}" inputmode="decimal" maxlength="16" value="${html(fieldMoney(value))}" placeholder="${placeholder}"><span aria-hidden="true">€</span></span></label>`;
}

function optionsMarkup(values, selected) {
  return values.map(([id, label]) => `<option value="${html(id)}" ${id === selected ? "selected" : ""}>${html(label)}</option>`).join("");
}

function formError(form, error) {
  $("[data-form-error]", form).textContent = error.message || String(error);
}

function moneyFromForm(formData, name, label) {
  const raw = formData.get(name);
  const cents = readMoney(raw);
  if (raw?.trim() && cents === null) throw new Error(`${label} doit être un montant positif avec deux décimales au maximum.`);
  return cents;
}

const ROUTE_OPTIONS = Object.entries(ROUTE_LABELS);
const PURCHASE_OPTIONS = [["idea", "Idée à garder"], ...Object.entries(PURCHASE_LABELS)];

function toggleField(input, visible) {
  input.closest("[data-conditional-field], label").hidden = !visible;
  input.disabled = !visible;
}

function readPreparationFields(form) {
  const values = form.elements;
  return normalizePreparation({
    isIdea: values.situation.value === "idea",
    purchaseStatus: values.situation.value,
    acquisitionStatus: values.acquisitionStatus.value,
    acquisitionRoute: values.acquisitionRoute.value,
    wrapStatus: values.wrapStatus.value,
  });
}

function updateGiftForm(form) {
  const values = form.elements;
  const preparation = readPreparationFields(form);
  const bought = preparation.purchaseStatus === "bought";
  const tracking = canTrackDelivery(preparation);
  toggleField(values.acquisitionStatus, bought);
  toggleField(values.acquisitionRoute, tracking);
  toggleField(values.eta, tracking);
  toggleField(values.actual, bought);
  toggleField(values.planned, preparation.purchaseStatus !== "not_needed");
  toggleField(values.wrapStatus, !preparation.isIdea);
  values.wrapStatus.innerHTML = optionsMarkup(wrapOptions(preparation), preparation.wrapStatus);
  const progress = $("[data-form-progress]", form);
  progress.hidden = preparation.isIdea;
  progress.innerHTML = giftProgressMarkup(preparation);
}

function openGiftForm({ person = "", gift, duplicate = false } = {}) {
  const occasion = activeOccasion();
  if (shared || occasion.archived) return;
  const editing = Boolean(gift && !duplicate);
  const defaults = editing ? gift : { ...gift, ...normalizePreparation({ isIdea: true }), eta: "", actual: null };
  showDialog(editing ? "Modifier le cadeau" : duplicate ? "Dupliquer le cadeau" : "Ajouter un cadeau", `
    <form id="gift-form" data-occasion="${html(occasion.id)}" data-id="${html(editing ? gift.id : "")}" data-updated="${html(editing ? gift.updatedAt : "")}">
      <label class="field">Cadeau ou idée<input name="giftName" required maxlength="120" value="${html(defaults.giftName)}" placeholder="Ex. Écharpe en laine" autofocus></label>
      <label class="field">Destinataire<input name="recipient" list="recipient-options" required maxlength="80" autocomplete="off" value="${html(defaults.recipient || person)}" placeholder="Choisir ou saisir un prénom"></label>
      <datalist id="recipient-options">${occasion.people.map(name => `<option>${html(name)}</option>`).join("")}</datalist>
      <div class="fields-grid preparation-fields">
        <label class="field">Situation d’achat<select name="situation">${optionsMarkup(PURCHASE_OPTIONS, defaults.isIdea ? "idea" : defaults.purchaseStatus)}</select></label>
        <label class="field">Acquisition<select name="acquisitionStatus">${optionsMarkup(Object.entries(ACQUISITION_LABELS), defaults.acquisitionStatus || "store")}</select></label>
        <label class="field">Mode de livraison<select name="acquisitionRoute">${optionsMarkup([["", "À préciser"], ...ROUTE_OPTIONS], defaults.acquisitionRoute)}</select></label>
        <label class="field">Date estimée de livraison<input name="eta" type="date" value="${html(defaults.eta)}"></label>
        <label class="field">Emballage<select name="wrapStatus">${optionsMarkup(wrapOptions(defaults), defaults.wrapStatus)}</select></label>
      </div>
      <div data-form-progress></div>
      <details class="form-details" ${editing || duplicate ? "open" : ""}><summary>Détails du cadeau</summary>
        <div class="fields-grid">
          <label class="field">Magasin ou lieu<input name="location" list="location-options" maxlength="80" value="${html(defaults.location)}" placeholder="Facultatif"></label>
          <datalist id="location-options">${occasion.locations.map(name => `<option>${html(name)}</option>`).join("")}</datalist>
          ${currencyInput("planned", "Prix prévu", defaults.planned)}
          ${currencyInput("actual", "Prix payé", defaults.actual)}
        </div>
        <label class="field">Lien du produit<input name="link" type="url" maxlength="2048" placeholder="https://…" value="${html(defaults.link)}"></label>
        <label class="field">Notes<textarea name="notes" rows="3" maxlength="2000" placeholder="Couleur, taille, idée de dernière minute…">${html(defaults.notes)}</textarea></label>
      </details>
      <div id="gift-history"></div>
      <p class="form-error" data-form-error role="alert"></p>
      <div class="dialog-actions"><button type="submit" class="button button-primary">Enregistrer</button><button type="button" class="button button-quiet" data-action="close-dialog">Annuler</button></div>
    </form>`);
  const form = $("#gift-form");
  updateGiftForm(form);
  renderHistoryHint(form, occasion.id);
}

function matchHistory(giftName, recipient, currentId) {
  if (!fold(recipient)) return [];
  return state.occasions.filter(occasion => occasion.id !== currentId && occasion.archived).flatMap(occasion =>
    occasion.gifts.filter(gift => fold(gift.recipient) === fold(recipient) && (!giftName || fold(gift.giftName) === fold(giftName)))
      .map(gift => `${gift.giftName} (${occasion.title})`)).slice(0, 5);
}

function renderHistoryHint(form, occasionId) {
  const history = matchHistory(form.elements.giftName.value, form.elements.recipient.value, occasionId);
  $("#gift-history", form).innerHTML = history.length ? `<p class="history-note">${icon("archive")}Déjà dans les archives · ${html(history.join(" · "))}</p>` : "";
}

async function saveGift(form) {
  const fields = new FormData(form);
  const occasionId = form.dataset.occasion;
  const giftId = form.dataset.id;
  const link = fields.get("link")?.trim() ?? "";
  if (link && !safeUrl(link)) throw new Error("Saisissez un lien complet commençant par https:// ou http://.");
  const planned = moneyFromForm(fields, "planned", "Le prix prévu");
  const actual = moneyFromForm(fields, "actual", "Le prix payé");
  const now = new Date().toISOString();
  const result = await commit(draft => {
    const occasion = localOccasion(draft, occasionId);
    if (!occasion || occasion.archived) return false;
    const existing = occasion.gifts.find(gift => gift.id === giftId);
    if (giftId && existing?.updatedAt !== form.dataset.updated) return false;
    const recipient = text(fields.get("recipient"), 80);
    const gift = normalizeGift({
      ...Object.fromEntries(fields), ...readPreparationFields(form),
      id: existing?.id ?? uid(), createdAt: existing?.createdAt ?? now, updatedAt: now,
      recipient: occasion.people.find(person => fold(person) === fold(recipient)) ?? recipient,
      planned: fields.has("planned") ? planned : existing?.planned,
      actual: fields.has("actual") ? actual : existing?.actual,
      eta: fields.has("eta") ? fields.get("eta") : existing?.eta, link,
    });
    if (!gift) throw new Error("Indiquez le cadeau et son destinataire.");
    const duplicate = duplicateOf(occasion.gifts, gift);
    const unchangedIdentity = existing && fold(existing.giftName) === fold(gift.giftName) && fold(existing.recipient) === fold(gift.recipient);
    if (duplicate && !unchangedIdentity && form.dataset.confirm !== JSON.stringify([fold(gift.recipient), fold(gift.giftName)])) {
      const error = new Error(`« ${duplicate.giftName} » existe déjà pour ${duplicate.recipient}. Appuyez de nouveau sur Enregistrer pour ajouter quand même.`);
      error.confirm = JSON.stringify([fold(gift.recipient), fold(gift.giftName)]);
      throw error;
    }
    if (existing) occasion.gifts[occasion.gifts.indexOf(existing)] = gift;
    else occasion.gifts.push(gift);
    occasion.people = uniqueNames([...occasion.people, gift.recipient]);
    occasion.locations = uniqueNames([...occasion.locations, gift.location]);
    return { gift, editing: Boolean(existing) };
  });
  if (!result) throw new Error("Cette occasion ou ce cadeau a changé dans un autre onglet.");
  const { gift, editing } = result;
  if (preferences.view === "list") {
    const nextFilter = gift.isIdea ? "idea" : stageOf(gift)[0];
    preferences.filters = { ...defaultFilters(), filter: nextFilter, more: !["buy", "wrap", "all"].includes(nextFilter) };
  }
  if (preferences.view === "people") preferences.selected = gift.recipient;
  closeDialog();
  render();
  toast(editing ? "Cadeau mis à jour." : gift.isIdea ? "Idée enregistrée." : "Cadeau ajouté.");
}

function showGift(gift) {
  const occasion = activeOccasion();
  showDialog(gift.giftName, renderGiftDetails(gift, {
    readOnly: Boolean(shared || occasion.archived),
    history: shared ? [] : matchHistory(gift.giftName, gift.recipient, occasion.id),
  }));
}

function markGift(gift) {
  switch (nextStep(gift)?.kind) {
    case "purchase": return openPurchase(gift);
    case "arrival": return openArrival(gift);
    case undefined: return;
    default: {
      const updated = advanceGift(gift);
      return changeGift(gift, () => updated, `Statut mis à jour · ${currentStatus(updated)}.`);
    }
  }
}

function openPurchase(gift) {
  if (nextStep(gift)?.kind !== "purchase") return;
  const methods = [["store", "Acheté en magasin"], ["home", "Commandé · Livraison à domicile"], ["relay", "Commandé · Livraison en point relais"]];
  showDialog("Enregistrer l’achat", `<form id="purchase-form" data-id="${html(gift.id)}" data-updated="${html(gift.updatedAt)}">
    <p class="detail-intro">${html(gift.giftName)} · ${html(gift.recipient)}</p>
    <label class="field">Mode d’acquisition<select name="method" autofocus>${optionsMarkup(methods, gift.eta ? "home" : "store")}</select></label>
    <label class="field">Date estimée de livraison<input name="eta" type="date" value="${html(gift.eta)}"></label>
    <label class="field">Emballage<select name="wrapStatus">${optionsMarkup(wrapOptions({ purchaseStatus: "bought", acquisitionStatus: "ordered" }), gift.wrapStatus)}</select></label>
    ${currencyInput("actual", "Prix payé", gift.actual, gift.planned === null ? "Facultatif" : fieldMoney(gift.planned))}
    ${gift.planned === null ? "" : `<p class="muted">Prix prévu · ${formatMoney(gift.planned)}</p>`}
    <p class="form-error" data-form-error role="alert"></p>
    <div class="dialog-actions"><button class="button button-primary" type="submit">Enregistrer</button><button class="button button-quiet" type="button" data-action="close-dialog">Annuler</button></div>
  </form>`);
  const form = $("#purchase-form");
  toggleField(form.elements.eta, form.elements.method.value !== "store");
}

function openArrival(gift) {
  showDialog("Enregistrer la livraison", `<form id="arrival-form" data-id="${html(gift.id)}" data-updated="${html(gift.updatedAt)}">
    <p class="detail-intro">${html(gift.giftName)} · ${html(gift.recipient)}</p>
    <label class="field">Où le colis a-t-il été livré ?<select name="method" autofocus>${optionsMarkup(ROUTE_OPTIONS, "home")}</select></label>
    <p class="form-error" data-form-error role="alert"></p>
    <div class="dialog-actions"><button class="button button-primary" type="submit">Enregistrer</button><button class="button button-quiet" type="button" data-action="close-dialog">Annuler</button></div>
  </form>`);
}

async function changeGift(previous, transform, message) {
  const occasionId = state.activeId;
  const updatedAt = new Date().toISOString();
  const changed = await commit(draft => {
    const occasion = localOccasion(draft, occasionId);
    const index = occasion?.gifts.findIndex(item => item.id === previous.id) ?? -1;
    if (index < 0 || occasion.archived) return false;
    const gift = occasion.gifts[index];
    if (gift.updatedAt !== previous.updatedAt) return false;
    occasion.gifts[index] = normalizeGift({ ...transform(gift), updatedAt });
    return true;
  });
  if (!changed) throw new Error("Ce cadeau a changé. Vérifiez son nouvel état.");
  if (dialog.open) closeDialog();
  else if (document.activeElement === document.body) {
    const next = [...content.querySelectorAll(".gift-next")].find(button => button.dataset.id === previous.id)
      ?? $(".gift-next", content) ?? $("#main");
    next.focus({ preventScroll: true });
  }
  toast(message, { run: async () => {
    const restored = await commit(draft => {
      const occasion = localOccasion(draft, occasionId);
      const index = occasion?.gifts.findIndex(item => item.id === previous.id && item.updatedAt === updatedAt) ?? -1;
      if (index < 0 || occasion.archived) return false;
      occasion.gifts[index] = { ...previous, updatedAt: new Date().toISOString() };
      return true;
    });
    toast(restored ? "Changement annulé." : "Ce cadeau a changé depuis cette action.");
  } });
}

function confirmDelete(gift) {
  showDialog("Supprimer le cadeau ?", `<p>« ${html(gift.giftName)} » sera retiré de cette occasion.</p>
    <div class="dialog-actions"><button type="button" class="button button-primary danger" data-action="confirm-delete" data-id="${html(gift.id)}">Supprimer</button><button type="button" class="button button-quiet" data-action="close-dialog" autofocus>Annuler</button></div>`);
}

async function deleteGift(gift) {
  const occasionId = state.activeId;
  const removed = await commit(draft => {
    const occasion = localOccasion(draft, occasionId);
    const index = occasion?.gifts.findIndex(item => item.id === gift.id) ?? -1;
    if (index < 0 || occasion.archived || occasion.gifts[index].updatedAt !== gift.updatedAt) return false;
    return occasion.gifts.splice(index, 1)[0];
  });
  closeDialog();
  if (!removed) return toast("Ce cadeau a déjà changé.");
  toast("Cadeau supprimé.", { run: async () => {
    const restored = await commit(draft => {
      const occasion = localOccasion(draft, occasionId);
      if (!occasion || occasion.archived || occasion.gifts.some(item => item.id === removed.id)) return false;
      occasion.gifts.push(removed);
      return true;
    });
    toast(restored ? "Cadeau restauré." : "Impossible de restaurer ce cadeau.");
  } });
}

function openBudget(person) {
  const occasion = activeOccasion();
  if (shared || occasion.archived) return;
  const entry = occasion.budgets.find(budget => fold(budget.person) === fold(person));
  showDialog(`Budget de ${person}`, `<form id="budget-form" data-occasion="${html(occasion.id)}" data-person="${html(person)}">
    ${currencyInput("cap", "Plafond pour cette occasion", entry?.cents, "Sans plafond")}
    <p class="muted">Laissez le montant vide pour retirer le plafond.</p><p class="form-error" data-form-error role="alert"></p>
    <div class="dialog-actions"><button type="submit" class="button button-primary">Enregistrer</button><button type="button" class="button button-quiet" data-action="close-dialog">Annuler</button></div>
  </form>`);
  $("input", dialogContent).focus();
}

async function saveBudget(form) {
  const cap = moneyFromForm(new FormData(form), "cap", "Le plafond");
  const { occasion: id, person } = form.dataset;
  if (!await commit(draft => {
    const occasion = localOccasion(draft, id);
    if (!occasion || occasion.archived || !occasion.people.includes(person)) return false;
    occasion.budgets = occasion.budgets.filter(entry => fold(entry.person) !== fold(person));
    if (cap !== null) occasion.budgets.push({ person, cents: cap });
  })) throw new Error("Cette occasion a changé.");
  closeDialog();
  toast("Budget mis à jour.");
}

function showMenu() {
  const occasion = localOccasion();
  showDialog("Options du carnet", `<div class="menu-list">
    <button type="button" data-action="occasions">${icon("calendar")}Changer d’occasion</button>
    ${occasion.gifts.length ? `<button type="button" data-action="share">${icon("share")}Partager des cadeaux</button>` : ""}
    ${occasion.room ? `<button type="button" data-action="manage-room">${icon("users")}Gérer les réservations</button>` : ""}
    ${occasion.archived ? "" : `<button type="button" data-action="edit-occasion">${icon("settings")}Paramètres de cette occasion</button>`}
    <button type="button" data-action="export">${icon("archive")}Exporter une sauvegarde</button>
    <button type="button" data-action="import">${icon("link")}Importer une sauvegarde ou un CSV</button>
  </div>`);
}

function showThemes() {
  const occasion = localOccasion();
  if (shared || occasion.archived) return;
  const cards = Object.entries(THEMES).map(([id, { label, emoji }]) => `
    <button class="theme-card" type="button" data-action="select-theme" data-theme="${id}" data-occasion="${html(occasion.id)}"
      aria-pressed="${id === occasion.theme}" ${id === occasion.theme ? "autofocus" : ""}>
      <span class="theme-card-decoration" aria-hidden="true">${emoji}</span>
      <span class="theme-card-label">${label}</span>
      <span class="theme-swatches" aria-hidden="true"><span></span><span></span><span></span></span>
    </button>`).join("");
  showDialog("Choisir un thème", `<div class="theme-grid">${cards}</div>`);
}

async function selectTheme(button) {
  const { theme, occasion } = button.dataset;
  if (shared || !Object.hasOwn(THEMES, theme)) return;
  const active = localOccasion();
  if (active.id === occasion && active.theme === theme) return;
  if (!await commit(draft => {
    const current = localOccasion(draft, occasion);
    if (draft.activeId !== occasion || !current || current.archived) return false;
    current.theme = theme;
  })) throw new Error("Cette occasion a changé.");
}

function showOccasions() {
  const tile = occasion => `<li><button type="button" class="occasion-tile" data-action="select-occasion" data-id="${html(occasion.id)}" ${state.activeId === occasion.id ? 'aria-current="true"' : ""}>
    ${icon(occasion.archived ? "archive" : "calendar")}
    <span><strong>${html(occasion.title)}</strong><small>${occasion.gifts.length} ${occasion.gifts.length === 1 ? "cadeau" : "cadeaux"}${occasion.date ? ` · ${formatDate(occasion.date)}` : ""}</small></span>
    ${state.activeId === occasion.id ? icon("check") : ""}
  </button></li>`;
  const present = state.occasions.filter(occasion => !occasion.archived);
  const archives = state.occasions.filter(occasion => occasion.archived);
  showDialog("Mes occasions", `
    <div class="dialog-actions first-actions"><button type="button" class="button button-primary" data-action="new-occasion">${icon("plus")}Nouvelle occasion</button></div>
    ${present.length ? `<ul class="plain-list occasion-list">${present.map(tile).join("")}</ul>` : "<p>Vous n’avez aucune occasion active.</p>"}
    ${archives.length ? `<h3 class="dialog-subtitle">Archives</h3><ul class="plain-list occasion-list">${archives.map(tile).join("")}</ul>` : ""}`);
}

function openOccasionForm(editing) {
  const occasion = localOccasion();
  const year = new Date().getFullYear() + Number(today().slice(5) > "12-25");
  const source = editing ? occasion : { title: "", theme: "noel", date: "" };
  showDialog(editing ? "Paramètres de l’occasion" : "Nouvelle occasion", `<form id="occasion-form" data-id="${html(editing ? occasion.id : "")}" data-copy="${html(occasion.id)}">
    <label class="field">Nom de l’occasion<input name="title" required maxlength="80" placeholder="Ex. Noël ${year}" value="${html(source.title)}" autofocus></label>
    <div class="fields-grid"><label class="field">Date (facultative)<input type="date" name="date" value="${html(source.date)}"></label>
    <label class="field">Thème<select name="theme">${optionsMarkup(Object.entries(THEMES).map(([id, { label }]) => [id, label]), source.theme)}</select></label></div>
    ${!editing && occasion.people.length ? '<label class="checkbox-field"><input type="checkbox" name="copyPeople">Reprendre les destinataires de l’occasion actuelle</label>' : ""}
    <p class="form-error" data-form-error role="alert"></p>
    <div class="dialog-actions"><button type="submit" class="button button-primary">${editing ? "Enregistrer" : "Créer l’occasion"}</button>
    ${editing ? `<button type="button" class="button button-outline" data-action="archive-occasion">${icon("archive")}Archiver</button>` : '<button type="button" class="button button-quiet" data-action="occasions">Annuler</button>'}</div>
  </form>`);
}

async function saveOccasion(form) {
  const fields = new FormData(form);
  const title = text(fields.get("title"), 80);
  if (!title) throw new Error("Donnez un nom à cette occasion.");
  const date = isoDate(fields.get("date"));
  const theme = fields.get("theme");
  const { id, copy } = form.dataset;
  const created = await commit(draft => {
    if (id) {
      const current = localOccasion(draft, id);
      if (!current || current.archived) return false;
      Object.assign(current, { title, date, theme });
    } else {
      const people = fields.has("copyPeople") ? localOccasion(draft, copy)?.people : [];
      const next = newOccasion({ title, date, theme, people });
      draft.occasions.push(next);
      draft.activeId = next.id;
    }
  });
  if (!created) throw new Error("Cette occasion a changé.");
  if (!id) resetView();
  closeDialog();
  render();
  toast(id ? "Occasion mise à jour." : "Nouvelle occasion créée.");
}

async function selectOccasion(id) {
  resetView();
  await commit(draft => {
    if (!localOccasion(draft, id)) return false;
    draft.activeId = id;
  });
  closeDialog();
  window.scrollTo({ top: 0 });
  $("#main").scrollTop = 0;
}

async function archiveOccasion(archived) {
  const id = state.activeId;
  await commit(draft => {
    const current = localOccasion(draft, id);
    if (!current) return false;
    current.archived = archived;
  });
  closeDialog();
  toast(archived ? "Occasion archivée." : "Occasion restaurée.");
}

function showAddPerson() {
  const occasion = localOccasion();
  showDialog("Ajouter un destinataire", `<form id="person-form" data-occasion="${html(occasion.id)}">
    <label class="field">Prénom ou nom<input name="person" required maxlength="80" autofocus></label>
    <p class="form-error" data-form-error role="alert"></p><div class="dialog-actions"><button type="submit" class="button button-primary">Ajouter</button></div>
  </form>`);
}

async function savePerson(form) {
  const person = text(new FormData(form).get("person"), 80);
  if (!person) throw new Error("Indiquez un prénom ou un nom.");
  if (!await commit(draft => {
    const occasion = localOccasion(draft, form.dataset.occasion);
    if (!occasion || occasion.archived) return false;
    occasion.people = uniqueNames([...occasion.people, person]);
  })) throw new Error("Cette occasion a changé.");
  closeDialog();
  preferences.selected = person;
  render();
  toast("Destinataire enregistré.");
}

function exportBackup() {
  const blob = new Blob([JSON.stringify(backupData(state), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `atelier-noel-${today()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  closeDialog();
  toast("Sauvegarde exportée.");
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 5_000_000) throw new Error("Le fichier dépasse la limite de 5 Mo.");
  const raw = await file.text();
  let incoming;
  try {
    incoming = file.name.toLowerCase().endsWith(".json") || /^\s*[[{]/u.test(raw) ? JSON.parse(raw) : parseDelimited(raw);
  } catch (error) {
    throw new Error(error instanceof SyntaxError ? "Le fichier JSON est invalide." : error.message);
  }
  if (localOccasion().archived && !BACKUP_VERSIONS.includes(incoming?.schemaVersion)) throw new Error("Sélectionnez une occasion active pour importer ces cadeaux.");
  const result = await commit(draft => mergeBackup(draft, incoming));
  preferences.filters = { ...defaultFilters(), filter: "all" };
  render();
  toast(`${result.added} ${result.added === 1 ? "cadeau importé" : "cadeaux importés"}${result.count ? ` · ${result.count} occasion${result.count > 1 ? "s" : ""}` : ""}${result.skipped ? ` · ${result.skipped} ignoré${result.skipped > 1 ? "s" : ""}` : ""}.`);
}

async function addDemo() {
  const id = state.activeId;
  const year = new Date().getFullYear();
  const timestamp = new Date().toISOString();
  const demos = [
    { giftName: "Écharpe en laine", recipient: "Pauline", location: "Maison 123", planned: 3990 },
    { giftName: "Livre de cuisine", recipient: "Camille", location: "Librairie", planned: 2500 },
    { giftName: "Bougie figuier", recipient: "Lucas", planned: 1800 },
    { giftName: "Casque audio", recipient: "Lucas", planned: 8900, actual: 8500, purchaseStatus: "bought", acquisitionStatus: "in_transit", acquisitionRoute: "home", eta: `${year}-12-08` },
    { giftName: "Jeu de société", recipient: "Camille", planned: 3200, actual: 3200, purchaseStatus: "bought", acquisitionStatus: "store" },
    { giftName: "Thé de Noël", recipient: "Pauline", planned: 2400, actual: 2400, purchaseStatus: "bought", acquisitionStatus: "store", wrapStatus: "wrapped" },
    { giftName: "Week-end détente", recipient: "Parents", planned: 21000, actual: 21000, purchaseStatus: "bought", acquisitionStatus: "home_delivered", wrapStatus: "wrapped" },
    { giftName: "Album photo", recipient: "Parents", planned: 3500, actual: 3300, purchaseStatus: "bought", acquisitionStatus: "store", wrapStatus: "wrapped" },
  ].map(item => ({ ...item, id: uid(), createdAt: timestamp, updatedAt: timestamp }));
  let demoBudget = false;
  const added = await commit(draft => {
    const occasion = localOccasion(draft, id);
    if (!occasion || occasion.archived || occasion.gifts.length) return false;
    mergeGifts(occasion, demos);
    demoBudget = !occasion.budgets.some(budget => fold(budget.person) === "pauline");
    if (demoBudget) occasion.budgets.push({ person: "Pauline", cents: 7500 });
  });
  if (!added) return;
  toast("Exemples ajoutés.", { run: async () => {
    const byId = new Set(demos.map(gift => gift.id));
    await commit(draft => {
      const current = localOccasion(draft, id);
      if (!current || current.archived) return false;
      current.gifts = current.gifts.filter(gift => !byId.has(gift.id) || gift.updatedAt !== gift.createdAt);
      if (demoBudget) current.budgets = current.budgets.filter(entry => entry.person !== "Pauline" || entry.cents !== 7500);
    });
    toast("Exemples retirés.");
  } });
}

function openShare() {
  const occasion = localOccasion();
  if (!occasion.gifts.length) return;
  shareSelection = { occasion: occasion.id, ids: new Set(occasion.gifts.map(item => item.id)), prices: false, notes: false };
  showDialog("Partager des cadeaux", `<div class="share-options">
    <p class="muted">Choisissez ce que vos proches pourront voir.</p>
    <div class="selection-heading"><strong>Cadeaux à inclure</strong><button type="button" class="button button-quiet" id="toggle-share-items" data-action="toggle-share-items">Tout désélectionner</button></div>
    <fieldset class="share-picker" aria-label="Cadeaux à partager">${occasion.gifts.map(gift =>
      `<label class="checkbox-field"><input type="checkbox" data-share-gift="${html(gift.id)}" aria-label="${html(`${gift.giftName} · ${gift.recipient}`)}" checked><span><strong>${html(gift.giftName)}</strong><small>${html(gift.recipient)}</small></span></label>`).join("")}</fieldset>
    <div class="privacy-options">
      <label class="checkbox-field"><input type="checkbox" id="share-prices">Inclure les prix</label>
      <label class="checkbox-field"><input type="checkbox" id="share-notes">Inclure les notes</label>
    </div>
    <section class="share-preview" aria-labelledby="share-preview-title"><h3 id="share-preview-title">Aperçu du partage</h3><div id="share-preview-body"></div></section>
    <div class="dialog-actions">
      <button type="button" class="button button-primary" data-action="share-link">${icon("link")}Créer un lien</button>
      <button type="button" class="button button-outline" data-action="share-text">Copier le résumé</button>
      ${occasion.room ? '<button type="button" class="button button-outline" data-action="manage-room">Gérer les réservations</button>'
        : '<button type="button" class="button button-outline" data-action="publish-room">Ouvrir les réservations</button>'}
    </div>
    <p class="muted share-explainer">Le lien de consultation contient la sélection du moment. Ouvrir les réservations envoie la sélection au serveur pour 30 jours.</p>
    <p class="form-error" id="share-error" role="alert"></p>
  </div>`);
  renderSharePreview();
}

function currentSnapshot() {
  if (!shareSelection) throw new Error("Rouvrez la fenêtre de partage.");
  const occasion = localOccasion(state, shareSelection.occasion);
  if (!occasion) throw new Error("Cette occasion n’existe plus.");
  const result = makeSnapshot(occasion, shareSelection.ids, shareSelection);
  if (!result.gifts.length) throw new Error("Sélectionnez au moins un cadeau.");
  return result;
}

function renderSharePreview() {
  const target = $("#share-preview-body");
  if (!target || !shareSelection) return;
  try {
    const snapshot = currentSnapshot();
    target.textContent = snapshotText(snapshot, formatMoney);
    $("#toggle-share-items").textContent = snapshot.gifts.length === localOccasion(state, shareSelection.occasion).gifts.length
      ? "Tout désélectionner" : "Tout sélectionner";
  } catch {
    target.textContent = "Aucun cadeau sélectionné.";
    $("#toggle-share-items").textContent = "Tout sélectionner";
  }
  for (const button of dialogContent.querySelectorAll('[data-action="share-link"], [data-action="share-text"], [data-action="publish-room"]')) {
    button.disabled = shareSelection.ids.size === 0;
  }
}

async function showShareResult(value, title, copyLabel) {
  showDialog(title, `<label class="field">${copyLabel}<textarea id="share-result" rows="3" readonly autofocus>${html(value)}</textarea></label>
    <div class="dialog-actions"><button type="button" class="button button-primary" data-action="copy-result">Copier</button>
      ${typeof navigator.share === "function" ? '<button type="button" class="button button-outline" data-action="native-share">Envoyer</button>' : ""}
      <button type="button" class="button button-quiet" data-action="share">Retour au partage</button></div>`);
  $("#share-result").select();
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const field = $("#share-result") || $("#reservation-link");
    if (field) {
      field.focus();
      field.select();
    }
    toast("Sélectionnez et copiez le texte.");
    return;
  }
  toast("Copié dans le presse-papiers.");
}

async function createShareLink() {
  const snapshot = currentSnapshot();
  const encoded = await encodeSnapshot(snapshot);
  if (dialog.open) await showShareResult(shareUrl("s", encoded), "Lien de consultation", "Lien à transmettre");
}

async function copyShareSummary() {
  const value = snapshotText(currentSnapshot(), formatMoney);
  await showShareResult(value, "Résumé des cadeaux", "Texte à transmettre");
  await copyText(value);
}

async function publishRoom() {
  const occasionId = shareSelection.occasion;
  const snapshot = currentSnapshot();
  if (snapshot.gifts.length > MAX_SHARED_GIFTS) throw new Error(`Sélectionnez au maximum ${MAX_SHARED_GIFTS} cadeaux pour les réservations.`);
  const room = await reservationApi("reservations", { method: "POST", body: snapshot });
  const saved = await commit(draft => {
    const occasion = localOccasion(draft, occasionId);
    if (!occasion || occasion.room) return false;
    occasion.room = room;
  });
  if (!saved) {
    await reservationApi(`reservations/${room.id}`, { method: "DELETE", token: room.owner });
    throw new Error("Un lien existe déjà pour cette occasion.");
  }
  if (dialog.open) await showManageRoom(room);
}

async function showManageRoom(room = localOccasion().room) {
  if (!room) return;
  const link = shareUrl("r", `${room.id}.${room.guest}`);
  const expires = formatDate(new Date(room.expires).toISOString().slice(0, 10));
  showDialog("Réservations de cadeaux", `<p class="muted">Toute personne qui a ce lien peut réserver un cadeau jusqu’au ${expires}.</p>
    <label class="field">Lien de réservation<input id="reservation-link" type="text" value="${html(link)}" readonly></label>
    <div class="dialog-actions"><button type="button" class="button button-primary" data-action="copy-room">${icon("link")}Copier le lien</button>
      <button type="button" class="button button-outline" data-action="manage-room">Actualiser</button>
      <button type="button" class="button button-danger" data-action="confirm-close-room">Fermer le lien</button></div>
    <div id="owner-reservations" class="owner-reservations" role="status">Chargement des réservations…</div>`);
  const output = $("#owner-reservations");
  try {
    const current = await reservationApi(`reservations/${room.id}`, { token: room.owner });
    if (!output.isConnected) return;
    output.innerHTML = current.reservations.length ? `<h3>Réservations actives</h3><ul class="plain-list">${current.reservations.map(entry => {
      const gift = current.gifts.find(item => item.id === entry.giftId);
      return `<li><span><strong>${html(gift?.giftName)}</strong><small>${html(entry.name)}</small></span><button type="button" class="button button-quiet" data-action="owner-cancel" data-id="${html(entry.giftId)}">Libérer</button></li>`;
    }).join("")}</ul>` : "<p>Aucune réservation pour le moment.</p>";
  } catch (error) {
    if (output.isConnected) output.textContent = error.message;
  }
}

async function closeRoom() {
  const occasion = localOccasion();
  const room = occasion.room;
  if (!room) return;
  try {
    await reservationApi(`reservations/${room.id}`, { method: "DELETE", token: room.owner });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  await commit(draft => {
    const current = localOccasion(draft, occasion.id);
    if (current?.room?.id !== room.id) return false;
    current.room = null;
  });
  closeDialog();
  toast("Lien de réservation fermé.");
}

function keyFor(roomId) {
  if (guestKeys.has(roomId)) return guestKeys.get(roomId);
  const storageKey = `atelier-noel-guest-${roomId}`;
  const previous = readStorage(storageKey);
  const key = /^[A-Za-z0-9_-]{43}$/u.test(previous ?? "") ? previous : randomGuestKey();
  guestKeys.set(roomId, key);
  writeStorage(storageKey, key);
  return key;
}

async function refreshRoom({ quiet = false } = {}) {
  const view = shared;
  if (view?.kind !== "live" || !view.id || view.refreshing) return;
  view.refreshing = true;
  try {
    const current = await reservationApi(`reservations/${view.id}`, { token: view.guest, guestKey: keyFor(view.id) });
    if (shared !== view) return;
    const changed = !view.gifts || view.error || JSON.stringify(view.reservations) !== JSON.stringify(current.reservations);
    Object.assign(view, current, { loading: false, error: "" });
    if (changed || !quiet) render();
  } catch (error) {
    if (shared !== view) return;
    view.loading = false;
    view.error = error.message;
    if (error.status === 404) {
      delete view.gifts;
      clearInterval(pollTimer);
    }
    render();
  } finally {
    view.refreshing = false;
  }
}

async function onHash() {
  const generation = ++roomGeneration;
  clearInterval(pollTimer);
  const hash = window.location.hash;
  if (hash.startsWith("#s=")) {
    closeDialog();
    shared = { kind: "snapshot", loading: true };
    render();
    try {
      const current = await decodeSnapshot(hash.slice(3));
      if (generation !== roomGeneration) return;
      shared = { kind: "snapshot", ...current };
    } catch (error) {
      if (generation !== roomGeneration) return;
      shared = { kind: "snapshot", error: error instanceof SyntaxError ? "Ce lien de partage est invalide." : error.message };
    }
  } else if (hash.startsWith("#r=")) {
    closeDialog();
    const room = parseRoomLink(hash.slice(3));
    shared = room ? { kind: "live", ...room, loading: true, reservations: [] }
      : { kind: "live", error: "Ce lien de réservation est invalide." };
    if (room) {
      render();
      await refreshRoom();
      if (generation !== roomGeneration) return;
      if (shared.gifts || shared.error === "Connexion indisponible. Réessayez en ligne.") {
        pollTimer = setInterval(() => {
          if (!document.hidden && navigator.onLine) void refreshRoom({ quiet: true });
        }, 12_000);
      }
    }
  } else {
    shared = null;
  }
  render();
}

function leaveShared() {
  const url = new URL(location.href);
  url.hash = "";
  history.replaceState(null, "", url);
  resetView();
  void onHash();
}

async function importShared() {
  const gifts = shared?.gifts;
  if (!gifts) return;
  if (localOccasion().archived) throw new Error("Ouvrez une occasion active dans votre carnet avant d’ajouter ces cadeaux.");
  const result = await commit(draft => mergeGifts(localOccasion(draft), gifts));
  leaveShared();
  preferences.filters.filter = "all";
  render();
  toast(`${result.added} ${result.added === 1 ? "cadeau ajouté" : "cadeaux ajoutés"} au carnet${result.skipped ? ` · ${result.skipped} déjà présent${result.skipped > 1 ? "s" : ""}` : ""}.`);
}

function openReservation(gift) {
  const name = readStorage("atelier-noel-guest-name");
  showDialog("Réserver ce cadeau", `<form id="reserve-form" data-id="${html(gift.id)}">
    <p class="detail-intro">${html(gift.giftName)} · ${html(gift.recipient)}</p>
    <label class="field">Votre prénom<input name="name" required maxlength="60" autocomplete="given-name" value="${html(name)}" autofocus></label>
    <p class="muted">Votre prénom sera visible par la personne qui a créé le lien.</p><p class="form-error" data-form-error role="alert"></p>
    <div class="dialog-actions"><button type="submit" class="button button-primary">Réserver</button><button type="button" class="button button-quiet" data-action="close-dialog">Annuler</button></div>
  </form>`);
}

async function guestReservation(giftId, name) {
  const view = shared;
  if (view?.kind !== "live" || !view.id) return;
  const guestKey = keyFor(view.id);
  try {
    const result = await reservationApi(`reservations/${view.id}/gifts/${giftId}`, {
      method: name ? "POST" : "DELETE", token: view.guest, guestKey,
      ...(name ? { body: { name } } : {}),
    });
    if (shared !== view) return;
    Object.assign(view, result, { error: "" });
    if (name) writeStorage("atelier-noel-guest-name", name);
    closeDialog();
    render();
    toast(name ? "Cadeau réservé." : "Réservation annulée.");
  } catch (error) {
    if (error.status === 409) void refreshRoom();
    throw error;
  }
}

async function runClick(button) {
  const action = button.dataset.action;
  const occasion = activeOccasion();
  const id = button.dataset.id;
  const person = button.dataset.person;
  const gift = id && occasion.gifts.find(item => item.id === id);
  const ownEditable = !shared && !occasion.archived;
  switch (action) {
    case "home": return shared ? leaveShared() : changeView("list");
    case "menu": return showMenu();
    case "themes": return showThemes();
    case "select-theme": return selectTheme(button);
    case "occasions": return showOccasions();
    case "edit-occasion": return openOccasionForm(true);
    case "new-occasion": return openOccasionForm(false);
    case "select-occasion": return selectOccasion(id);
    case "archive-occasion":
      return showDialog("Archiver cette occasion ?", `<p>Les cadeaux et leur budget resteront consultables dans les archives.</p><div class="dialog-actions">
        <button type="button" class="button button-primary" data-action="confirm-archive">Archiver</button><button type="button" class="button button-quiet" data-action="edit-occasion">Annuler</button></div>`);
    case "confirm-archive": return archiveOccasion(true);
    case "restore-occasion": return archiveOccasion(false);
    case "close-dialog": return closeDialog();
    case "dismiss-toast": return hideToast();
    case "add": return openGiftForm({ person });
    case "open-gift": if (gift) showGift(gift); return;
    case "edit-gift": if (gift && ownEditable) openGiftForm({ gift }); return;
    case "duplicate-gift": if (gift && ownEditable) openGiftForm({ gift, duplicate: true }); return;
    case "delete-gift": if (gift && ownEditable) confirmDelete(gift); return;
    case "confirm-delete": if (gift && ownEditable) return deleteGift(gift); return;
    case "advance": if (gift && ownEditable) return markGift(gift); return;
    case "select-person":
      preferences.selected = person;
      render();
      [...content.querySelectorAll('[data-action="select-person"]')].find(item => item.dataset.person === person)?.focus({ preventScroll: true });
      return;
    case "add-person": if (ownEditable) showAddPerson(); return;
    case "edit-budget": return openBudget(person);
    case "add-demo": return addDemo();
    case "filters":
      preferences.filters.more = !preferences.filters.more;
      $("#advanced-filters").hidden = !preferences.filters.more;
      button.setAttribute("aria-expanded", String(preferences.filters.more));
      if (preferences.filters.more) $("#gift-search").focus();
      return;
    case "reset-filters":
      preferences.filters = { ...defaultFilters(), filter: "all", more: preferences.filters.more };
      render();
      $('[data-list-filter="all"]', content)?.focus();
      return;
    case "export": return exportBackup();
    case "import":
      closeDialog();
      $("#import-file").click();
      return;
    case "share": return openShare();
    case "toggle-share-items": {
      const all = localOccasion(state, shareSelection.occasion).gifts;
      shareSelection.ids = shareSelection.ids.size === all.length ? new Set() : new Set(all.map(item => item.id));
      for (const input of dialogContent.querySelectorAll("[data-share-gift]")) input.checked = shareSelection.ids.has(input.dataset.shareGift);
      return renderSharePreview();
    }
    case "share-link": return createShareLink();
    case "share-text": return copyShareSummary();
    case "copy-result": return copyText($("#share-result").value);
    case "native-share":
      try {
        await navigator.share({ title: "Atelier Noël", text: $("#share-result").value });
      } catch (error) {
        if (error.name !== "AbortError") throw error;
      }
      return;
    case "publish-room": return publishRoom();
    case "manage-room": return showManageRoom();
    case "copy-room": return copyText($("#reservation-link").value);
    case "confirm-close-room":
      return showDialog("Fermer le lien de réservation ?", '<p>Le lien et ses réservations seront supprimés du serveur.</p><div class="dialog-actions"><button type="button" class="button button-primary danger" data-action="close-room">Fermer le lien</button><button type="button" class="button button-quiet" data-action="manage-room">Annuler</button></div>');
    case "close-room": return closeRoom();
    case "owner-cancel": {
      const room = localOccasion().room;
      await reservationApi(`reservations/${room.id}/gifts/${id}`, { method: "DELETE", token: room.owner });
      toast("Cadeau libéré.");
      return showManageRoom(room);
    }
    case "reserve": if (gift) openReservation(gift); return;
    case "cancel-reservation": return guestReservation(id, "");
    case "refresh-room": return refreshRoom();
    case "leave-shared": return leaveShared();
    case "import-shared": return importShared();
    default: return;
  }
}

document.addEventListener("click", async event => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.viewTarget) {
    changeView(button.dataset.viewTarget);
    return;
  }
  if (button.dataset.listFilter) {
    preferences.filters.filter = button.dataset.listFilter;
    for (const filter of content.querySelectorAll("[data-list-filter]")) filter.setAttribute("aria-pressed", String(filter === button));
    renderSearchResults();
    return;
  }
  if (button.id === "toast-action") {
    const action = toastAction;
    hideToast();
    try { await action?.run(); } catch (error) { toast(error.message); }
    return;
  }
  if (!button.dataset.action) return;
  const pending = ["publish-room", "share-link", "owner-cancel", "close-room", "cancel-reservation"].includes(button.dataset.action);
  if (pending) button.disabled = true;
  try {
    await runClick(button);
  } catch (error) {
    const output = $("#share-error") ?? $("#dialog-error");
    if (output && dialog.open) {
      output.hidden = false;
      output.textContent = error.message;
    } else toast(error.message);
  } finally {
    if (pending && button.isConnected) button.disabled = false;
  }
});

document.addEventListener("input", event => {
  const input = event.target;
  if (input.id === "gift-search") {
    preferences.filters.query = input.value;
    renderSearchResults();
  }
  if (input.closest("#gift-form") && ["giftName", "recipient"].includes(input.name)) {
    const form = input.form;
    delete form.dataset.confirm;
    renderHistoryHint(form, form.dataset.occasion);
  }
});

document.addEventListener("change", event => {
  const input = event.target;
  const filterKey = { "filter-person": "person", "filter-location": "location", "filter-sort": "sort" }[input.id];
  if (filterKey) {
    preferences.filters[filterKey] = input.value;
    renderSearchResults();
  }
  if (input.id === "import-file") {
    void importFile(input.files[0]).catch(error => toast(error.message));
    input.value = "";
  }
  if (input.form?.id === "gift-form" && ["situation", "acquisitionStatus", "acquisitionRoute", "wrapStatus"].includes(input.name)) {
    updateGiftForm(input.form);
  }
  if (input.form?.id === "purchase-form" && input.name === "method") toggleField(input.form.elements.eta, input.value !== "store");
  if (!shareSelection) return;
  if (input.dataset.shareGift) {
    if (input.checked) shareSelection.ids.add(input.dataset.shareGift);
    else shareSelection.ids.delete(input.dataset.shareGift);
  } else if (input.id === "share-prices") {
    shareSelection.prices = input.checked;
  } else if (input.id === "share-notes") {
    shareSelection.notes = input.checked;
  } else return;
  renderSharePreview();
});

const forms = {
  "gift-form": saveGift,
  "budget-form": saveBudget,
  "occasion-form": saveOccasion,
  "person-form": savePerson,
  "purchase-form": async form => {
    const gift = localOccasion().gifts.find(item => item.id === form.dataset.id);
    if (!gift || gift.updatedAt !== form.dataset.updated || nextStep(gift)?.kind !== "purchase") throw new Error("Ce cadeau a changé.");
    const fields = new FormData(form);
    const actual = moneyFromForm(fields, "actual", "Le prix payé");
    const updated = advanceGift(gift, fields.get("method"));
    await changeGift(gift, () => ({
      ...updated, actual, wrapStatus: fields.get("wrapStatus"), eta: fields.has("eta") ? fields.get("eta") : gift.eta,
    }), `Achat enregistré · ${ACQUISITION_LABELS[updated.acquisitionStatus]}.`);
  },
  "arrival-form": async form => {
    const gift = localOccasion().gifts.find(item => item.id === form.dataset.id);
    if (!gift || gift.updatedAt !== form.dataset.updated || nextStep(gift)?.kind !== "arrival") throw new Error("Ce cadeau a changé.");
    const updated = advanceGift(gift, new FormData(form).get("method"));
    await changeGift(gift, () => updated, `Statut mis à jour · ${ACQUISITION_LABELS[updated.acquisitionStatus]}.`);
  },
  "reserve-form": async form => {
    const name = text(new FormData(form).get("name"), 60);
    if (!name) throw new Error("Indiquez votre prénom.");
    await guestReservation(form.dataset.id, name);
  },
};

document.addEventListener("submit", async event => {
  const form = event.target;
  const handler = forms[form.id];
  if (!handler) return;
  event.preventDefault();
  const submit = event.submitter ?? $('button[type="submit"]', form);
  if (!submit || submit.disabled) return;
  submit.disabled = true;
  formError(form, "");
  try {
    await handler(form);
  } catch (error) {
    if (error.confirm) form.dataset.confirm = error.confirm;
    formError(form, error);
  } finally {
    submit.disabled = false;
  }
});

window.addEventListener("hashchange", () => void onHash());
window.addEventListener("online", () => void refreshRoom());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshRoom({ quiet: true });
});
window.addEventListener("storage", event => {
  if (event.key !== STORAGE_KEY || storageDirty) return;
  const fresh = normalizeState(fromJson(event.newValue));
  if (!fresh) return;
  if (state.activeId !== fresh.activeId) resetView();
  state = fresh;
  if (!shared) render();
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js").catch(error => console.error("Installation du mode hors ligne impossible.", error.message));
}
void onHash();

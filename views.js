import { fold, formatDate, formatMoney, giftsFor, personBudget, today, totals } from "./model.js";
import {
  STAGES, PURCHASE_LABELS, ACQUISITION_LABELS, WRAP_LABELS, ROUTE_LABELS, canReserve, canTrackDelivery,
  currentStatus, giftProgress, nextStep, overallProgress, stageOf,
} from "./preparation.js";

export function html(value) {
  return String(value ?? "").replace(/[&<>"']/gu, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

export const icon = (name) => `<span class="icon icon-${name}" aria-hidden="true"></span>`;
const countLabel = (count, singular, plural = `${singular}s`) => `${count} ${count === 1 ? singular : plural}`;
const moneyLabel = (cents) => cents === null ? "—" : formatMoney(cents);

function giftPrice(gift) {
  if (gift.purchaseStatus === "not_needed") return null;
  return gift.purchaseStatus === "bought" ? gift.actual ?? gift.planned : gift.planned;
}

function statusBadge(gift) {
  return `<span class="status ${stageOf(gift)[0]}">${currentStatus(gift)}</span>`;
}

function progressMarkup(percent, label, kind) {
  return `<span class="progress-meter ${kind}"><progress value="${percent}" max="100" aria-label="${label}">${percent} %</progress>
    <span aria-hidden="true">${percent} %</span></span>`;
}

export function giftProgressMarkup(gift) {
  return progressMarkup(giftProgress(gift), "Avancement du cadeau", "gift-progress");
}

export function progressLine(gifts) {
  const { ready } = totals(gifts);
  return `<p class="progress-label">${ready} ${ready === 1 ? "cadeau prêt" : "cadeaux prêts"} sur ${gifts.length}</p>
    ${progressMarkup(overallProgress(gifts), "Avancement global", "occasion-progress")}`;
}

function stageButton(gift, compact = false) {
  const step = nextStep(gift);
  if (!step) return "";
  return `<button type="button" class="button button-outline gift-next ${compact ? "compact" : ""}" data-action="advance" data-id="${html(gift.id)}" aria-label="${html(`${step.label} · ${gift.giftName}`)}">${step.label}</button>`;
}

function reservationButton(gift, reservations) {
  const current = reservations.find(entry => entry.giftId === gift.id);
  if (current?.mine) {
    return `<button type="button" class="button button-outline gift-next" data-action="cancel-reservation" data-id="${html(gift.id)}" aria-label="${html(`Annuler ma réservation · ${gift.giftName}`)}">Annuler ma réservation</button>`;
  }
  if (current) return `<span class="status ready">${icon("check")}Réservé</span>`;
  if (!canReserve(gift)) return "";
  return `<button type="button" class="button button-outline gift-next" data-action="reserve" data-id="${html(gift.id)}" aria-label="${html(`Réserver · ${gift.giftName}`)}">Réserver</button>`;
}

function deliveryLabel(gift) {
  if (!gift.eta || !canTrackDelivery(gift)) return "";
  const date = today();
  const late = gift.eta < date;
  const formatted = formatDate(gift.eta, { withYear: gift.eta.slice(0, 4) !== date.slice(0, 4) });
  return `<span class="gift-eta ${late ? "is-late" : ""}">${icon("truck")}<span>${late ? "En retard · " : "Prévu le "}<time datetime="${gift.eta}">${formatted}</time></span></span>`;
}

function giftRow(gift, options) {
  const price = giftPrice(gift);
  const meta = [gift.recipient, gift.location].filter(Boolean).map(html).join(" <span aria-hidden=\"true\">·</span> ");
  const action = options.reservations ? reservationButton(gift, options.reservations)
    : options.readOnly ? "" : stageButton(gift, true);
  return `<li class="gift-row">
    <button type="button" class="gift-open" data-action="open-gift" data-id="${html(gift.id)}">
      <span class="gift-mark">${icon("gift")}</span>
      <span class="gift-copy">
        <strong>${html(gift.giftName)}</strong>
        <span class="gift-meta">${meta}</span>
        ${price === null ? "" : `<span class="gift-price">${formatMoney(price)}</span>`}
        ${statusBadge(gift)}
        ${giftProgressMarkup(gift)}
        ${deliveryLabel(gift)}
      </span>
    </button>
    <div class="gift-aside">${action}</div>
  </li>`;
}

export function giftRows(gifts, options = {}) {
  return `<ul class="gift-list" aria-label="Cadeaux">${gifts.map(gift => giftRow(gift, options)).join("")}</ul>`;
}

export function emptyState(message, description, button = "") {
  return `<div class="empty-state"><span class="empty-icon">${icon("gift")}</span>
    <h2>${message}</h2><p>${description}</p>${button}</div>`;
}

const LIST_FILTERS = [
  ["buy", "À acheter"], ["wrap", "À emballer"], ["all", "Tous"], ["delivery", "Livraison et retrait"], ["ready", "Prêts"], ["idea", "Idées"],
];
const SORTS = [["default", "Ajouts récents"], ["name", "Destinataire"], ["shop", "Lieu"], ["price", "Prix décroissant"], ["delivery", "Livraison prévue"]];

function optionsList(values, current, placeholder) {
  return `<option value="">${placeholder}</option>${values.map(value =>
    `<option value="${html(value)}"${value === current ? " selected" : ""}>${html(value)}</option>`).join("")}`;
}

export function renderList(occasion, gifts, controls, readOnly) {
  const { filter, query, person, location, sort, more } = controls;
  const quickFilters = LIST_FILTERS.slice(0, 3).map(([id, label]) => `<button type="button" class="filter-chip" data-list-filter="${id}" aria-pressed="${filter === id}">${label}</button>`).join("");
  const advanced = LIST_FILTERS.slice(3).map(([id, label]) => `<button type="button" class="filter-chip" data-list-filter="${id}" aria-pressed="${filter === id}">${label}</button>`).join("");
  const activeAdvanced = filter !== "all" && !["buy", "wrap"].includes(filter) || person || location || sort !== "default";
  const content = gifts.length ? giftRows(gifts, { readOnly }) :
    occasion.gifts.length ? emptyState("Aucun cadeau dans cette vue", "Essayez une autre étape ou effacez les filtres.",
      `<button type="button" class="button button-outline" data-action="reset-filters">Voir tous les cadeaux</button>`)
      : emptyState("Votre carnet est vide", readOnly ? "Cette occasion ne contient aucun cadeau." : "Notez une première idée pour quelqu’un.",
        readOnly ? "" : `<button type="button" class="button button-outline" data-action="add-demo">Essayer avec des exemples</button>`);
  return `<section class="list-view" aria-label="Liste des cadeaux">
    <div class="list-tools">
      <div class="quick-filters" role="group" aria-label="Étapes">${quickFilters}</div>
      <button type="button" class="icon-button surface-button filter-toggle" data-action="filters" aria-label="Recherche et filtres" aria-expanded="${more}" aria-controls="advanced-filters">${icon("filter")}${activeAdvanced ? '<span class="filter-indicator"></span>' : ""}</button>
    </div>
    <div class="advanced-filters" id="advanced-filters" ${more ? "" : "hidden"}>
      <label class="search-field">${icon("search")}<input type="search" id="gift-search" placeholder="Rechercher un cadeau, un prénom…" aria-label="Rechercher un cadeau" value="${html(query)}"></label>
      <div class="advanced-grid">
        <label>Destinataire<select id="filter-person">${optionsList(occasion.people, person, "Tous")}</select></label>
        <label>Lieu<select id="filter-location">${optionsList(occasion.locations, location, "Tous")}</select></label>
        <label>Trier par<select id="filter-sort">${SORTS.map(([id, label]) => `<option value="${id}" ${sort === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      </div>
      <div class="quick-filters secondary-filters" role="group" aria-label="Autres étapes">${advanced}<button type="button" class="button button-quiet" data-action="reset-filters">Effacer les filtres</button></div>
    </div>
    <div id="gift-results">${content}</div>
  </section>`;
}

function budgetLine(occasion, person, summary) {
  const cap = personBudget(occasion, person);
  return `<p class="person-budget">${cap === null ? "Budget à définir" : `${formatMoney(cap)} de budget`}</p>
    <p class="muted budget-note">${formatMoney(summary.actual)} dépensés <span aria-hidden="true">·</span> ${formatMoney(summary.planned)} prévus</p>`;
}

export function renderPeople(occasion, selected, readOnly) {
  if (!occasion.people.length) return emptyState("Aucun destinataire", "Ajoutez un cadeau ou un prénom pour commencer.",
    readOnly ? "" : `<button type="button" class="button button-outline" data-action="add-person">${icon("plus")}Ajouter un prénom</button>`);
  const gifts = giftsFor(occasion, selected);
  const summary = totals(gifts);
  const list = occasion.people.map(person => `<button type="button" class="person-picker"
      data-action="select-person" data-person="${html(person)}" aria-pressed="${fold(person) === fold(selected)}">
    <span class="monogram" aria-hidden="true">${html(Array.from(person)[0]?.toLocaleUpperCase("fr"))}</span>
    <span class="person-name">${html(person)}</span><span class="person-count">${countLabel(giftsFor(occasion, person).length, "cadeau", "cadeaux")}</span>
  </button>`).join("");
  const rows = gifts.length ? `<div class="person-table">
    <div class="person-table-head" aria-hidden="true"><span>Cadeau</span><span>État</span><span>Prix</span></div>
    <ul class="plain-list">${gifts.map(gift => `<li><button type="button" class="person-row" data-action="open-gift" data-id="${html(gift.id)}">
      <span class="gift-copy"><strong>${html(gift.giftName)}</strong>${giftProgressMarkup(gift)}${deliveryLabel(gift)}</span>${statusBadge(gift)}<span class="person-price">${moneyLabel(giftPrice(gift))}</span></button></li>`).join("")}</ul>
    </div>` : `<p class="inline-empty">Aucune idée enregistrée pour ${html(selected)}.</p>`;
  return `<section class="people-view" aria-label="Cadeaux par personne">
    <aside class="people-sidebar"><div class="section-heading"><h2>Destinataires</h2>${readOnly ? "" :
      `<button type="button" class="icon-button surface-button" data-action="add-person" aria-label="Ajouter un prénom">${icon("plus")}</button>`}</div>${list}</aside>
    <div class="person-detail">
      <div class="person-detail-head"><div><h2>${html(selected)}</h2>${budgetLine(occasion, selected, summary)}</div>
        ${readOnly ? "" : `<button type="button" class="button button-outline" data-action="edit-budget" data-person="${html(selected)}">${icon("pencil")}Plafond</button>`}</div>
      ${rows}
      ${readOnly ? "" : `<button type="button" class="button button-quiet person-add" data-action="add" data-person="${html(selected)}">${icon("plus")}Ajouter un cadeau pour ${html(selected)}</button>`}
    </div>
  </section>`;
}

export function renderBoard(occasion, readOnly) {
  return `<section class="board-view" aria-label="Tableau des préparatifs">
    ${STAGES.map(([stage, label]) => {
      const gifts = occasion.gifts.filter(gift => stageOf(gift)[0] === stage);
      return `<section class="board-column board-${stage}"><div class="board-heading">
        <h2>${stage === "ready" ? "Prêts" : label}</h2><span>${gifts.length}</span></div>
        ${gifts.length ? `<ul class="plain-list">${gifts.map(gift => `<li class="board-card">
          <button type="button" class="board-open" data-action="open-gift" data-id="${html(gift.id)}">
            <strong>${html(gift.giftName)}</strong><span class="gift-meta">${html(gift.recipient)}${giftPrice(gift) === null ? "" : ` · ${formatMoney(giftPrice(gift))}`}</span>${statusBadge(gift)}${giftProgressMarkup(gift)}${deliveryLabel(gift)}
          </button>${readOnly ? "" : stageButton(gift)}</li>`).join("")}</ul>` :
          `<p class="board-empty">Aucun cadeau</p>`}
      </section>`;
    }).join("")}
  </section>`;
}

export function renderBudget(occasion, readOnly) {
  const summary = totals(occasion.gifts);
  const rows = occasion.people.map(person => {
    const { planned, actual, projected } = totals(giftsFor(occasion, person));
    const cap = personBudget(occasion, person);
    const remaining = cap === null ? null : cap - projected;
    return `<li class="budget-row">
      <div><strong>${html(person)}</strong>${remaining === null ? "" : `<span class="budget-remaining ${remaining < 0 ? "is-late" : ""}">${formatMoney(Math.abs(remaining))} ${remaining < 0 ? "au-dessus du plafond" : "de marge estimée"}</span>`}</div>
      <div><span class="mobile-label">Prévus</span>${formatMoney(planned)}</div>
      <div><span class="mobile-label">Dépensés</span>${formatMoney(actual)}</div>
      <div><span class="mobile-label">Plafond</span>${readOnly ? moneyLabel(cap) : `<button type="button" class="button button-outline budget-edit" data-action="edit-budget" data-person="${html(person)}" aria-label="${html(`Modifier le plafond · ${person}`)}">${cap === null ? "Définir" : formatMoney(cap)}${icon("pencil")}</button>`}</div>
    </li>`;
  }).join("");
  return `<section class="budget-view" aria-label="Budget des cadeaux">
    <div class="budget-summary">
      <div><span>Prévu</span><strong>${formatMoney(summary.planned)}</strong></div>
      <div><span>Dépensé</span><strong>${formatMoney(summary.actual)}</strong></div>
      <div><span>Total estimé à terme</span><strong>${formatMoney(summary.projected)}</strong></div>
    </div>
    ${summary.missing ? `<p class="muted budget-note">${summary.missing} ${summary.missing === 1 ? "achat sans prix payé renseigné" : "achats sans prix payé renseigné"}.</p>` : ""}
    ${rows ? `<h2>Par personne</h2><div class="budget-table">
        <div class="budget-row budget-table-head" aria-hidden="true"><span>Destinataire</span><span>Prévus</span><span>Dépensés</span><span>Plafond</span></div>
        <ul class="plain-list">${rows}</ul></div>` : emptyState("Votre budget commence ici", "Ajoutez des cadeaux pour suivre le prévu et le payé.")}
  </section>`;
}

export function renderGiftDetails(gift, { readOnly, history = [] } = {}) {
  const prices = gift.purchaseStatus !== "not_needed" && (gift.planned !== null || gift.actual !== null);
  const route = canTrackDelivery(gift) && ROUTE_LABELS[gift.acquisitionRoute];
  return `<p class="detail-intro">${html(gift.recipient)}${gift.location ? ` · ${html(gift.location)}` : ""}</p>
    ${giftProgressMarkup(gift)}
    <dl class="detail-grid preparation-summary">
      <div><dt>Achat</dt><dd>${gift.isIdea ? "Idée à garder" : PURCHASE_LABELS[gift.purchaseStatus]}</dd></div>
      ${gift.acquisitionStatus ? `<div><dt>Acquisition</dt><dd>${ACQUISITION_LABELS[gift.acquisitionStatus]}${route ? ` · ${route}` : ""}</dd></div>` : ""}
      ${gift.isIdea ? "" : `<div><dt>Emballage</dt><dd>${WRAP_LABELS[gift.wrapStatus]}</dd></div>`}
    </dl>
    ${deliveryLabel(gift)}
    ${prices ? `<dl class="detail-grid">
      ${gift.planned === null ? "" : `<div><dt>Prix prévu</dt><dd>${formatMoney(gift.planned)}</dd></div>`}
      ${gift.actual === null || gift.purchaseStatus !== "bought" ? "" : `<div><dt>Prix payé</dt><dd>${formatMoney(gift.actual)}</dd></div>`}</dl>` : ""}
    ${gift.notes ? `<p class="gift-notes">${html(gift.notes)}</p>` : ""}
    ${gift.link ? `<p><a class="button button-outline" href="${html(gift.link)}" target="_blank" rel="noopener noreferrer">${icon("external-link")}Voir le produit</a></p>` : ""}
    ${history.length ? `<p class="history-note">${icon("archive")}${html(history.join(" · "))}</p>` : ""}
    ${readOnly ? "" : `<div class="dialog-actions">
      <button type="button" class="button button-primary" data-action="edit-gift" data-id="${html(gift.id)}">${icon("pencil")}Modifier</button>
      ${stageButton(gift)}
      <button type="button" class="button button-outline" data-action="duplicate-gift" data-id="${html(gift.id)}">Dupliquer</button>
      <button type="button" class="button button-danger" data-action="delete-gift" data-id="${html(gift.id)}">Supprimer</button></div>`}`;
}

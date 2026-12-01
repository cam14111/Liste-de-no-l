export const PURCHASE_LABELS = {
  to_buy: "À acheter",
  bought: "Acheté",
  not_needed: "Pas d’achat nécessaire",
};

export const ACQUISITION_LABELS = {
  store: "Acheté en magasin",
  ordered: "Commandé",
  in_transit: "En cours de livraison",
  home_delivered: "Livré à domicile",
  relay_waiting: "Disponible en point relais",
  collected: "Récupéré",
};

export const WRAP_LABELS = {
  not_wrapped: "À emballer",
  pre_wrapped: "Déjà emballé à l’achat",
  wrapped: "Emballé",
  not_needed: "Pas besoin d’emballage",
};

export const ROUTE_LABELS = { home: "À domicile", relay: "En point relais" };

export const STAGES = [
  ["buy", "À acheter"],
  ["delivery", "Livraison et retrait"],
  ["wrap", "À emballer"],
  ["ready", "Prêt"],
];

const LEGACY_DELIVERY = { none: "ordered", transit: "in_transit", delivered: "home_delivered", na: "store" };
const MAIL_STEPS = {
  home: ["ordered", "in_transit", "home_delivered"],
  relay: ["ordered", "in_transit", "relay_waiting", "collected"],
  // An old order can have no recorded destination. Its last milestone is availability.
  unknown: ["ordered", "in_transit", "available"],
};
const PLACE = { home_delivered: "home", relay_waiting: "relay", collected: "relay" };
const AVAILABLE = new Set(["store", "home_delivered", "collected"]);
const ON_THE_WAY = new Set(["ordered", "in_transit"]);

export function isAvailable(gift) {
  return gift.purchaseStatus === "not_needed" || gift.purchaseStatus === "bought" && AVAILABLE.has(gift.acquisitionStatus);
}

export function canTrackDelivery(gift) {
  return gift.purchaseStatus === "bought" && ON_THE_WAY.has(gift.acquisitionStatus);
}

export function wrapOptions(gift) {
  return Object.entries(WRAP_LABELS).filter(([status]) => (
    (status !== "wrapped" || isAvailable(gift)) && (status !== "pre_wrapped" || gift.purchaseStatus === "bought")
  ));
}

export function normalizePreparation(gift) {
  const isIdea = gift.isIdea === true || gift.purchaseStatus === "idea";
  const purchaseStatus = !isIdea && Object.hasOwn(PURCHASE_LABELS, gift.purchaseStatus) ? gift.purchaseStatus : "to_buy";
  let acquisitionStatus = "";
  let acquisitionRoute = "";
  if (purchaseStatus === "bought") {
    acquisitionStatus = Object.hasOwn(ACQUISITION_LABELS, gift.acquisitionStatus) ? gift.acquisitionStatus
      : Object.hasOwn(LEGACY_DELIVERY, gift.deliveryStatus) ? LEGACY_DELIVERY[gift.deliveryStatus] : "ordered";
    acquisitionRoute = PLACE[acquisitionStatus] ?? (ON_THE_WAY.has(acquisitionStatus) && Object.hasOwn(ROUTE_LABELS, gift.acquisitionRoute)
      ? gift.acquisitionRoute : "");
  }
  const normalized = { isIdea, purchaseStatus, acquisitionStatus, acquisitionRoute };
  // Older records could mark a purchase wrapped while it was still in transit.
  const legacyWrapped = !Object.hasOwn(gift, "acquisitionStatus") && gift.wrapStatus === "wrapped"
    && purchaseStatus === "bought" && !isAvailable(normalized);
  const proposedWrap = legacyWrapped ? "pre_wrapped" : gift.wrapStatus;
  const wrapStatus = !isIdea && wrapOptions(normalized).some(([status]) => status === proposedWrap) ? proposedWrap : "not_wrapped";
  return { ...normalized, wrapStatus };
}

export function giftProgress(gift) {
  if (gift.isIdea) return 0;
  let completed = 0;
  let required = 0;
  if (gift.purchaseStatus !== "not_needed") {
    if (gift.purchaseStatus === "to_buy" || gift.acquisitionStatus === "store") {
      required += 1;
      if (gift.acquisitionStatus === "store") completed += 1;
    } else {
      const steps = MAIL_STEPS[gift.acquisitionRoute || "unknown"];
      required += steps.length;
      completed += steps.indexOf(gift.acquisitionStatus) + 1;
    }
  }
  if (gift.wrapStatus !== "not_needed") {
    required += 1;
    if (gift.wrapStatus !== "not_wrapped") completed += 1;
  }
  return required ? Math.round(completed / required * 100) : 100;
}

export function overallProgress(gifts) {
  if (!gifts.length) return 0;
  const progress = gifts.map(giftProgress);
  const rounded = Math.round(progress.reduce((sum, value) => sum + value, 0) / progress.length);
  return progress.every(value => value === 100) ? 100 : Math.min(rounded, 99);
}

export function stageOf(gift) {
  if (gift.purchaseStatus === "to_buy") return STAGES[0];
  if (!isAvailable(gift)) return STAGES[1];
  return gift.wrapStatus === "not_wrapped" ? STAGES[2] : STAGES[3];
}

export function currentStatus(gift) {
  if (gift.isIdea) return "Idée";
  if (gift.purchaseStatus === "to_buy") return PURCHASE_LABELS.to_buy;
  if (!isAvailable(gift)) return ACQUISITION_LABELS[gift.acquisitionStatus];
  return WRAP_LABELS[gift.wrapStatus];
}

const STEPS = {
  keep: "Retenir l’idée",
  purchase: "Enregistrer l’achat",
  dispatch: "Marquer expédié",
  home: "Marquer livré à domicile",
  relay: "Marquer arrivé au relais",
  arrival: "Enregistrer la livraison",
  collect: "Marquer récupéré",
  wrap: "Marquer emballé",
};

export function nextStep(gift) {
  let kind;
  if (gift.isIdea) kind = "keep";
  else if (gift.purchaseStatus === "to_buy") kind = "purchase";
  else if (gift.acquisitionStatus === "ordered") kind = "dispatch";
  else if (gift.acquisitionStatus === "in_transit") kind = gift.acquisitionRoute || "arrival";
  else if (gift.acquisitionStatus === "relay_waiting") kind = "collect";
  else if (gift.wrapStatus === "not_wrapped") kind = "wrap";
  return kind ? { kind, label: STEPS[kind] } : null;
}

export function advanceGift(gift, route) {
  const kind = nextStep(gift)?.kind;
  const patch = {
    keep: { isIdea: false },
    purchase: route === "store" ? { purchaseStatus: "bought", acquisitionStatus: "store" }
      : Object.hasOwn(ROUTE_LABELS, route) ? { purchaseStatus: "bought", acquisitionStatus: "ordered", acquisitionRoute: route } : null,
    dispatch: { acquisitionStatus: "in_transit" },
    home: { acquisitionStatus: "home_delivered" },
    relay: { acquisitionStatus: "relay_waiting" },
    arrival: Object.hasOwn(ROUTE_LABELS, route) ? { acquisitionStatus: route === "relay" ? "relay_waiting" : "home_delivered" } : null,
    collect: { acquisitionStatus: "collected" },
    wrap: { wrapStatus: "wrapped" },
  }[kind];
  if (!patch) return gift;
  const next = { ...gift, ...patch };
  return { ...next, ...normalizePreparation(next) };
}

export function canReserve(gift) {
  return gift.purchaseStatus === "to_buy";
}

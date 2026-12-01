import test from "node:test";
import assert from "node:assert/strict";
import { backupData, mergeBackup, migrateLegacy, normalizeGift, normalizeState } from "../model.js";
import { advanceGift, canReserve, canTrackDelivery, currentStatus, giftProgress, nextStep, overallProgress, stageOf } from "../preparation.js";
import { decodeSnapshot, encodeSnapshot, makeSnapshot } from "../sharing.js";

const gift = (fields = {}) => normalizeGift({ id: "gift", giftName: "Album", recipient: "Alex", ...fields });

function route(method, wrapped, expected) {
  let current = gift({ wrapStatus: wrapped });
  assert.equal(giftProgress(current), 0);
  current = advanceGift(current, method);
  for (const [status, progress, next] of expected) {
    assert.equal(current.acquisitionStatus, status);
    assert.equal(giftProgress(current), progress);
    assert.equal(nextStep(current)?.kind ?? null, next);
    current = advanceGift(current);
  }
  return current;
}

test("un achat en magasin passe directement à l’emballage", () => {
  const ready = route("store", "not_wrapped", [
    ["store", 50, "wrap"], ["store", 100, null],
  ]);
  assert.equal(currentStatus(ready), "Emballé");
  assert.equal(stageOf(ready)[0], "ready");
});

test("une livraison à domicile crédite la commande, l’expédition et la réception", () => {
  route("home", "not_wrapped", [
    ["ordered", 25, "dispatch"], ["in_transit", 50, "home"], ["home_delivered", 75, "wrap"], ["home_delivered", 100, null],
  ]);
});

test("le point relais crédite le retrait séparément et attend l’emballage", () => {
  route("relay", "not_wrapped", [
    ["ordered", 20, "dispatch"], ["in_transit", 40, "relay"], ["relay_waiting", 60, "collect"],
    ["collected", 80, "wrap"], ["collected", 100, null],
  ]);
  const waiting = gift({ purchaseStatus: "bought", acquisitionStatus: "relay_waiting", wrapStatus: "not_needed" });
  assert.equal(giftProgress(waiting), 75);
  assert.equal(stageOf(waiting)[0], "delivery");
  assert.equal(canTrackDelivery(waiting), false);
  assert.equal(giftProgress(advanceGift(waiting)), 100);
});

test("l’emballage dispensé ou déjà fait n’empêche pas d’atteindre 100 %", () => {
  for (const wrapStatus of ["pre_wrapped", "not_needed"]) {
    assert.equal(giftProgress(gift({ purchaseStatus: "bought", acquisitionStatus: "store", wrapStatus })), 100);
    assert.ok(giftProgress(gift({ purchaseStatus: "bought", acquisitionStatus: "in_transit", acquisitionRoute: "home", wrapStatus })) < 100);
  }
  const handmade = gift({ purchaseStatus: "not_needed" });
  assert.equal(giftProgress(handmade), 0);
  assert.equal(stageOf(handmade)[0], "wrap");
  assert.equal(giftProgress(advanceGift(handmade)), 100);
  assert.equal(giftProgress(gift({ purchaseStatus: "not_needed", wrapStatus: "not_needed" })), 100);
  assert.equal(canReserve(handmade), false);
});

test("les changements rétroactifs recalculent les étapes et écartent les contradictions", () => {
  const purchased = gift({ purchaseStatus: "bought", acquisitionStatus: "collected", wrapStatus: "wrapped", eta: "2026-12-12" });
  const corrected = gift({ ...purchased, acquisitionStatus: "in_transit", acquisitionRoute: "relay" });
  assert.equal(corrected.wrapStatus, "not_wrapped");
  assert.equal(corrected.eta, "2026-12-12");
  assert.equal(giftProgress(corrected), 40);
  assert.equal(canTrackDelivery(corrected), true);
  const boughtInStore = gift({ ...corrected, acquisitionStatus: "store" });
  assert.equal(boughtInStore.acquisitionRoute, "");
  assert.equal(canTrackDelivery(boughtInStore), false);
  const skipped = gift({ purchaseStatus: "bought", acquisitionStatus: "home_delivered", wrapStatus: "wrapped" });
  assert.equal(giftProgress(skipped), 100);
  const reverted = gift({ ...skipped, purchaseStatus: "to_buy" });
  assert.equal(reverted.acquisitionStatus, "");
  assert.equal(reverted.wrapStatus, "not_wrapped");
  assert.equal(giftProgress(reverted), 0);
  const ready = gift({ purchaseStatus: "not_needed", wrapStatus: "not_needed" });
  assert.equal(overallProgress([ready, corrected]), 70);
  assert.equal(overallProgress([]), 0);
  assert.equal(overallProgress(Array.from({ length: 300 }, () => ready).concat(reverted)), 99);
});

test("les idées, les données v3 et les liens historiques gardent leur sens", async () => {
  const occasion = migrateLegacy([]).occasions[0];
  const oldGifts = [
    { id: "idea", giftName: "Idée", recipient: "Alex", purchaseStatus: "idea" },
    { id: "store", giftName: "Boutique", recipient: "Alex", purchaseStatus: "bought", deliveryStatus: "na", wrapStatus: "wrapped" },
    { id: "mail", giftName: "Colis", recipient: "Alex", purchaseStatus: "bought", deliveryStatus: "transit", wrapStatus: "wrapped", eta: "2026-12-08" },
  ];
  const old = { schemaVersion: 3, activeId: occasion.id, occasions: [{ ...occasion, gifts: oldGifts }] };
  const migrated = normalizeState(old);
  const [idea, store, mail] = migrated.occasions[0].gifts;
  assert.equal(migrated.schemaVersion, 4);
  assert.equal(idea.isIdea, true);
  assert.equal(advanceGift(idea).isIdea, false);
  assert.equal(giftProgress(store), 100);
  assert.equal(mail.wrapStatus, "pre_wrapped");
  assert.equal(mail.eta, "2026-12-08");
  assert.equal(nextStep(mail).kind, "arrival");
  assert.equal(advanceGift(mail, "relay").acquisitionStatus, "relay_waiting");
  const imported = migrateLegacy([]);
  assert.equal(mergeBackup(imported, old).added, 3);
  assert.equal(normalizeState(backupData(imported)).occasions[0].gifts[2].id, "mail");
  const shared = makeSnapshot(migrated.occasions[0], ["mail"]);
  const decoded = await decodeSnapshot(await encodeSnapshot(shared));
  assert.equal(decoded.gifts[0].acquisitionStatus, "in_transit");
});

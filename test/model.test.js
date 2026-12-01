import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceGift, backupData, mergeBackup, migrateLegacy, newOccasion, parseDelimited,
  readMoney, stageOf, totals,
} from "../model.js";
import { decodeSnapshot, encodeSnapshot, makeSnapshot } from "../sharing.js";

test("la migration conserve les cadeaux, les statuts et les préférences de l’ancienne PWA", () => {
  const state = migrateLegacy([
    { id: "buy", recipient: "Élodie", giftName: "Livre", location: "Librairie", price: "39,90", notes: "À dédicacer" },
    { id: "done", recipient: "Élodie", giftName: "Écharpe", location: "Magasin", price: 24,
      purchaseStatus: "bought", deliveryStatus: "na", wrapStatus: "wrapped" },
  ], { recipients: ["Alex"], locations: ["Web"] }, "birthday");
  const [occasion] = state.occasions;
  assert.equal(occasion.theme, "birthday");
  assert.deepEqual(occasion.people, ["Alex", "Élodie"]);
  assert.deepEqual(occasion.locations, ["Librairie", "Magasin", "Web"]);
  assert.equal(occasion.gifts[0].notes, "À dédicacer");
  assert.equal(occasion.gifts[0].planned, 3990);
  assert.equal(occasion.gifts[0].actual, null);
  assert.deepEqual(totals(occasion.gifts), { planned: 6390, actual: 2400, projected: 6390, missing: 0, ready: 1 });
});

test("avancer un cadeau respecte les étapes avec ou sans livraison", () => {
  const base = { purchaseStatus: "to_buy", deliveryStatus: "none", wrapStatus: "not_wrapped", planned: 2000, actual: null };
  const ordered = advanceGift(base, "delivery");
  const collected = advanceGift(base, "store");
  assert.equal(stageOf(ordered)[0], "delivery");
  assert.equal(stageOf(collected)[0], "wrap");
  assert.equal(stageOf(advanceGift(ordered))[0], "wrap");
  assert.equal(stageOf(advanceGift(collected))[0], "ready");
  assert.equal(totals([ordered]).missing, 1);
  assert.equal(totals([{ ...ordered, actual: 2500 }]).projected, 2500);
});

test("l’import délimité accepte les anciens formats et les montants français", () => {
  assert.equal(readMoney("1 234,56 €"), 123456);
  assert.equal(readMoney("1,234.56"), 123456);
  assert.equal(readMoney("0"), 0);
  assert.equal(readMoney("-1"), null);
  assert.equal(readMoney("1,001"), null);
  const rows = parseDelimited('destinataire;lieu;cadeau;prix;achat;livraison;emballage\r\nZoé;;"Livre; édition ""rouge""" ;39,90;acheté;livré;emballé\r\n');
  const state = migrateLegacy([]);
  assert.deepEqual(mergeBackup(state, rows), { added: 1, skipped: 0, count: 0 });
  assert.equal(state.occasions[0].gifts[0].giftName, 'Livre; édition "rouge"');
  assert.equal(stageOf(state.occasions[0].gifts[0])[0], "ready");
  assert.deepEqual(mergeBackup(state, rows), { added: 0, skipped: 1, count: 0 });
});

test("une restauration ouvre l’occasion sauvegardée et reste fusionnable", () => {
  const original = migrateLegacy([]);
  const occasion = newOccasion({
    title: "Fête de famille", archived: true, people: ["Zoé"], budgets: [{ person: "Zoé", cents: 10000 }],
    gifts: [{ id: "mon-cadeau", giftName: "Livre", recipient: "Zoé", planned: 2990 }],
  });
  original.occasions.push(occasion);
  original.activeId = occasion.id;
  const target = migrateLegacy([]);
  const backup = backupData(original);
  assert.deepEqual(mergeBackup(target, backup), { count: 2, added: 1, skipped: 0 });
  assert.equal(target.occasions.length, 2);
  assert.equal(target.activeId, occasion.id);
  assert.equal(target.occasions.at(-1).budgets[0].cents, 10000);
  assert.equal(target.occasions.at(-1).archived, true);
  assert.deepEqual(mergeBackup(target, backup), { count: 0, added: 0, skipped: 1 });
});

test("les liens ne contiennent que la sélection publiée et s’ouvrent avec le format historique", async () => {
  const occasion = newOccasion({
    title: "Notre liste", gifts: [
      { id: "selected", giftName: "Sac", recipient: "Zoé", planned: 3000, notes: "Ne pas montrer" },
      { id: "excluded", giftName: "Surprise", recipient: "Léa", planned: 3000 },
    ],
  });
  const snapshot = makeSnapshot(occasion, ["selected"]);
  assert.equal("planned" in snapshot.gifts[0], false);
  assert.equal("notes" in snapshot.gifts[0], false);
  const decoded = await decodeSnapshot(await encodeSnapshot(snapshot));
  assert.equal(decoded.title, "Notre liste");
  assert.deepEqual(decoded.gifts.map(item => item.id), ["selected"]);
  const old = Buffer.from(JSON.stringify({ v: 1, gifts: [{ id: "sample", giftName: "Carte", recipient: "Zoé", location: "Boutique", price: 10 }] })).toString("base64url");
  assert.equal((await decodeSnapshot("0." + old)).gifts[0].planned, 1000);
  await assert.rejects(() => decodeSnapshot("1." + "a".repeat(30001)), /trop long/u);
});

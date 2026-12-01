import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { makeServer } from "../server.mjs";

const token = () => randomBytes(32).toString("base64url");

async function listen(database) {
  const server = await makeServer({ database });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    close: () => server.listening ? new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) : undefined,
    async request(path, { method = "GET", credential, key, body } = {}) {
      const response = await fetch(origin + path, { method, headers: {
        ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
        ...(key ? { "X-Atelier-Guest": key } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      }, body: body && JSON.stringify(body) });
      return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
    },
  };
}

test("les réservations sont exclusives, privées pour les invités et persistantes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "atelier-reservations-"));
  const database = join(directory, "test.sqlite");
  let instance = await listen(database);
  try {
    const created = await instance.request("/api/reservations", { method: "POST", body: { v: 3, title: "Notre Noël", gifts: [
      { id: "gift-1", giftName: "Un livre", recipient: "Élodie" },
      { id: "gift-2", giftName: "Une lampe", recipient: "Alix", purchaseStatus: "bought" },
    ] } });
    assert.equal(created.status, 201);
    assert.equal(created.cache, "no-store");
    const { id, owner, guest } = created.data;
    const room = `/api/reservations/${id}`;
    const gift = `${room}/gifts/gift-1`;
    assert.equal((await instance.request(room, { credential: token() })).status, 404);
    assert.equal((await instance.request(room, { method: "DELETE", credential: guest })).status, 405);
    assert.equal((await instance.request(`${room}/gifts/gift-2`, { method: "POST", credential: guest, key: token(), body: { name: "Anne" } })).status, 409);

    const guests = [{ name: "Léa", key: token() }, { name: "Toni", key: token() }];
    const results = await Promise.all(guests.map(({ name, key }) =>
      instance.request(gift, { method: "POST", credential: guest, key, body: { name } })));
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const winner = guests[results.findIndex(result => result.status === 200)];
    const loser = guests.find(entrant => entrant !== winner);
    assert.deepEqual((await instance.request(room, { credential: guest, key: loser.key })).data.reservations, [{ giftId: "gift-1", mine: false }]);
    assert.deepEqual((await instance.request(room, { credential: guest, key: winner.key })).data.reservations, [{ giftId: "gift-1", mine: true }]);
    assert.equal((await instance.request(gift, { method: "DELETE", credential: guest, key: loser.key })).status, 409);

    await instance.close();
    instance = await listen(database);
    assert.equal((await instance.request(room, { credential: owner })).data.reservations[0].name, winner.name);
    assert.equal((await instance.request(gift, { method: "DELETE", credential: owner })).status, 200);
    assert.equal((await instance.request(room, { method: "DELETE", credential: owner })).status, 200);
    assert.equal((await instance.request(room, { credential: guest })).status, 404);
  } finally {
    await instance.close();
    await rm(directory, { force: true, recursive: true });
  }
});

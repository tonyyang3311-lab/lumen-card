import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { spawnSync } from "node:child_process";
const origin = "http://127.0.0.1:" + Number(process.env.PORT || 3311);
async function read() {
  const r = await fetch(origin + "/api/account");
  assert.equal(r.status, 200);
  return r.json();
}
let initial;
for (let i = 0; i < 60; i++) {
  try {
    initial = await read();
    break;
  } catch {
    await wait(500);
  }
}
assert.ok(initial, "Server did not start");
assert.ok((await (await fetch(origin)).text()).includes("Lumen"));
assert.ok(
  initial.available + initial.held + initial.settled === initial.funded,
);
const id = crypto.randomUUID();
const msg = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "propose_card_payment",
    arguments: { id, merchant: "Vector API", cents: 340 },
  },
};
const child = spawnSync(process.execPath, ["--import", "tsx", "src/agent.ts"], {
  input: JSON.stringify(msg) + "\n",
  timeout: 10000,
  encoding: "utf8",
});
assert.equal(child.status, 0, child.stderr);
assert.equal(JSON.parse(child.stdout).result.isError, false);
const next = await read();
assert.equal(next.payments.find((p) => p.id === id).state, "pending");
assert.equal(initial.available, next.available);
assert.ok(
  (
    await fetch(origin + "/api/payments/" + id + "/decline", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: "{}",
    })
  ).ok,
);
assert.equal((await read()).available, initial.available);
console.log(
  "OK • HTML, account totals, stdio proposal, human decline, unchanged balance",
);

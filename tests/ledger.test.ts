import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { approval, centsFrom, Invalid } from "../src/model";
import { mockTransfer, parseDeposit } from "../src/deposit";
import { ledger, type Ledger } from "../src/ledger";
import { reviewer } from "../src/review";
import { dispatch } from "../src/agent";
import { api } from "../src/http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

let now = Date.now();
let bank: Ledger;
const signer = privateKeyToAccount(generatePrivateKey());
const pay = (id: string, cents = 2490) =>
  bank.propose(id, "Atlas Cloud", cents);
async function sign(id: string) {
  return signer.signTypedData(
    approval(await bank.challenge(id, signer.address)),
  );
}
async function approve(id: string) {
  return bank.act(id, "approve", await sign(id));
}
async function check(a: number, h: number, s: number) {
  const v = await bank.view();
  assert.deepEqual([v.available, v.held, v.settled], [a, h, s]);
  assert.equal(v.available + v.held + v.settled, v.funded);
}
before(async () => {
  bank = await ledger(process.env.TEST_DATABASE_URL, () => now);
  const v = await bank.view();
  assert.equal(
    v.funded + v.payments.length,
    0,
    "Tests need a fresh, dedicated empty database",
  );
});
after(async () => {
  await bank?.close();
});

test("Decimal parsing avoids floating point and sub-cent truncation", () => {
  assert.equal(centsFrom("0.29"), 29);
  assert.equal(centsFrom("2.3"), 230);
  for (const bad of ["3.141", "4e3", "-3", "0x2", "", "00.10"])
    assert.equal(centsFrom(bad), 0);
});
test("Wrong chain, token, confirmations or reverted receipt cannot fund", () => {
  const r = mockTransfer("f", 100);
  for (const p of [
    { chainId: 1 },
    { address: r.txHash },
    { success: false },
    { confirmations: 11 },
    { index: -1 },
  ])
    assert.throws(() => parseDeposit({ ...r, ...p }), Invalid);
});
test("Only the configured USDC recipient and exact cents are accepted", () => {
  const r = mockTransfer("f", 100);
  assert.throws(
    () =>
      parseDeposit({ ...r, topics: [r.topics[0], r.topics[2], r.topics[1]] }),
    Invalid,
  );
  assert.throws(
    () =>
      parseDeposit({
        ...r,
        data: encodeAbiParameters([{ type: "uint256" }], [10001n]),
      }),
    Invalid,
  );
});
test("20 concurrent deliveries of the same Transfer credit once", async () => {
  const results = await Promise.all(
    Array.from({ length: 20 }, () => bank.fund(mockTransfer("fund", 10000))),
  );
  assert.equal(results.filter((x) => x.credited).length, 1);
  assert.equal((await bank.view()).entries.length, 1);
  await check(10000, 0, 0);
});
test("Log index differentiates events, changed amount for same log rejected", async () => {
  const r = mockTransfer("fund", 10000);
  await assert.rejects(bank.fund(mockTransfer("fund", 10001)), Invalid);
  await bank.fund({ ...r, index: 1 });
  await check(20000, 0, 0);
});
test("Invalid amounts, unknown merchants and object keys rejected", async () => {
  for (const amount of [-1, 0, 2.34, 50001, NaN, Infinity])
    await assert.rejects(pay("bad", amount), Invalid);
  for (const merchant of ["External", "constructor", "__proto__"])
    await assert.rejects(bank.propose("bad", merchant, 100), Invalid);
});
test("20 concurrent Agent retries yield one pending order with no hold", async () => {
  await Promise.all(Array.from({ length: 20 }, () => pay("a")));
  assert.equal((await bank.view()).payments.length, 1);
  await check(20000, 0, 0);
});
test("An idempotency key cannot be used with a different payload", async () => {
  await assert.rejects(pay("a", 100), Invalid);
  await assert.rejects(bank.propose("a", "Vector API", 2490), Invalid);
});
test("Capture without authorization, missing signature and unknown order rejected", async () => {
  await assert.rejects(bank.act("a", "capture"), Invalid);
  await assert.rejects(bank.act("a", "approve"), Invalid);
  await assert.rejects(bank.act("oops", "decline"), Invalid);
});
test("Changing amount, merchant or order invalidates the signature", async () => {
  const c = await bank.challenge("a", signer.address);
  for (const p of [{ cents: 200 }, { merchant: "Vector API" }, { id: "b" }]) {
    const sig = await signer.signTypedData(approval({ ...c, ...p }));
    await assert.rejects(bank.act("a", "approve", sig), Invalid);
  }
  await check(20000, 0, 0);
});
test("Wrong key, stale nonce and expired challenge are refused", async () => {
  const c = await bank.challenge("a", signer.address);
  const other = privateKeyToAccount(generatePrivateKey());
  await assert.rejects(
    bank.act("a", "approve", await other.signTypedData(approval(c))),
    Invalid,
  );
  const stale = await sign("a"),
    latest = await sign("a");
  await assert.rejects(bank.act("a", "approve", stale), Invalid);
  now += 120001;
  await assert.rejects(bank.act("a", "approve", latest), Invalid);
});
test("Concurrent confirmations freeze once and retain the recovered signer", async () => {
  const sig = await sign("a");
  const r = await Promise.all([
    bank.act("a", "approve", sig),
    bank.act("a", "approve", sig),
  ]);
  assert.equal(r.filter((x) => !x.replayed).length, 1);
  assert.equal((await bank.view()).payments[0].signer, signer.address);
  await check(17510, 2490, 0);
});
test("No second debit on capture and no reversal after settlement", async () => {
  await bank.act("a", "capture");
  await bank.act("a", "capture");
  await assert.rejects(bank.act("a", "reverse"), Invalid);
  await check(17510, 0, 2490);
});
test("Only one concurrent refund credits the available balance", async () => {
  await Promise.all([bank.act("a", "refund"), bank.act("a", "refund")]);
  await check(20000, 0, 0);
});
test("Insufficient funds roll back without a journal entry", async () => {
  await pay("b", 20001);
  const sig = await sign("b"),
    before = await bank.view();
  await assert.rejects(bank.act("b", "approve", sig), Invalid);
  assert.deepEqual(await bank.view(), before);
});
test("Declined payment cannot be signed later", async () => {
  await bank.act("b", "decline");
  await assert.rejects(sign("b"), Invalid);
  await check(20000, 0, 0);
});
test("Pausing blocks new requests and holds but permits release", async () => {
  await pay("c");
  await approve("c");
  await pay("d");
  const sig = await sign("d");
  await bank.pause(true);
  await assert.rejects(pay("e"), Invalid);
  await assert.rejects(bank.act("d", "approve", sig), Invalid);
  await bank.act("c", "reverse");
  await bank.act("c", "reverse");
  await check(20000, 0, 0);
  await bank.pause(false);
});
test("Concurrent settlement and reversal have exactly one winner", async () => {
  await approve("d");
  const r = await Promise.allSettled([
    bank.act("d", "capture"),
    bank.act("d", "reverse"),
  ]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  const v = await bank.view();
  assert.equal(v.held, 0);
  assert.equal(v.available + v.settled, 20000);
});
test("Overlapping approvals cannot overspend one account", async () => {
  await pay("x", 15000);
  await pay("y", 15000);
  const result = await Promise.allSettled([approve("x"), approve("y")]);
  assert.equal(result.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((await bank.view()).held, 15000);
});
test("Reconciliation is repeatable and covers every entry", async () => {
  assert.ok(await bank.pending());
  assert.ok(await bank.reconcile());
  assert.equal(await bank.reconcile(), 0);
  const v = await bank.view();
  assert.equal(v.verified, v.entries.length);
});
test("Local API enforces origin, propose-only inputs, statement and JSON validation", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  server.on("request", api(bank, origin, bank.reconcile));
  try {
    const post = (body: string, from = origin) =>
      fetch(origin + "/api/agent/propose", {
        method: "POST",
        headers: { origin: from, "content-type": "application/json" },
        body,
      });
    const valid = { merchant: "Canvas Pro", id: "api", cents: 100 };
    assert.equal((await post("{}", "https://invalid.example")).status, 403);
    assert.equal((await post("{")).status, 400);
    assert.equal(
      (await post(JSON.stringify({ ...valid, state: "held" }))).status,
      409,
    );
    assert.equal((await post(JSON.stringify(valid))).status, 200);
    const csv = await (await fetch(origin + "/api/statement.csv")).text();
    assert.ok(csv.includes("available_after_cents"));
    assert.ok(csv.includes("Atlas Cloud"));
  } finally {
    server.close();
  }
});
test("Startup recovers a committed entry awaiting reconciliation", async () => {
  await bank.fund(mockTransfer("after-restart", 100));
  const runner = await reviewer(bank, process.env.TEST_REDIS_URL);
  try {
    if (!process.env.TEST_REDIS_URL) await runner.notify();
    for (let i = 0; i < 60 && (await bank.pending()); i++) await delay(100);
    assert.equal(await bank.pending(), undefined);
  } finally {
    await runner.close();
  }
});

test("MCP exposes just one tool and blocks attempts to sign or settle", async () => {
  const tools = await dispatch({ id: 1, method: "tools/list" }, 3311);
  const json = JSON.stringify(tools);
  assert.match(json, /propose_card_payment/);
  assert.ok(!json.includes('"name":"approve"'));
  for (const name of ["approve", "capture", "fund", "refund"]) {
    const r = await dispatch(
      { id: 2, method: "tools/call", params: { name } },
      3311,
    );
    assert.equal(r && "error" in r && r.error.code, -32602);
  }
});
test("An MCP proposal appears in the account without moving any money", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  server.on("request", api(bank, "http://127.0.0.1:" + port, bank.reconcile));
  try {
    const before = await bank.view();
    const req = {
      id: 1,
      method: "tools/call",
      params: {
        name: "propose_card_payment",
        arguments: { id: "via-mcp", merchant: "Vector API", cents: 300 },
      },
    };
    const r = await dispatch(req, port);
    assert.match(JSON.stringify(r), /pending/);
    await dispatch(req, port);
    const after = await bank.view();
    assert.equal(after.payments[0].id, "via-mcp");
    assert.equal(after.payments.length, before.payments.length + 1);
    assert.equal(after.available, before.available);
    assert.deepEqual(after.entries, before.entries);
  } finally {
    server.close();
  }
});

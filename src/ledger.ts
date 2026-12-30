import { randomUUID } from "node:crypto";
import { isAddress, verifyTypedData, type Hex } from "viem";
import { connect, schema, type SQL } from "./database";
import { parseDeposit, type Receipt } from "./deposit";
import {
  approval,
  Invalid,
  offers,
  LIMIT,
  type Account,
  type Challenge,
  type Entry,
  type Payment,
  type Step,
  type Summary,
} from "./model";

const transitions = {
  approve: ["pending", "held", -1, 1, 0],
  decline: ["pending", "declined", 0, 0, 0],
  capture: ["held", "settled", 0, -1, 1],
  reverse: ["held", "reversed", 1, -1, 0],
  refund: ["settled", "refunded", 1, 0, -1],
} as const;
type Internal = Payment & {
  nonce: string | null;
  expires: string;
  challenge_address: Hex;
};
const cols = "id,merchant,cents,state,signer";
const wallet =
  "SELECT available,held,settled,funded,paused FROM wallet WHERE id=1";
export async function ledger(url?: string, clock = Date.now) {
  const db = await connect(url);
  await db.transaction(async (q) => {
    for (const sql of schema) await q(sql);
  });
  // One shared demo card. Lock the wallet before the order on every mutation.
  const write = <T>(f: (q: SQL, a: Account) => Promise<T>) =>
    db.transaction(async (q) =>
      f(q, (await q<Account>(wallet + " FOR UPDATE"))[0]),
    );
  async function get(q: SQL, id: string) {
    const row = (
      await q<Internal>("SELECT * FROM payment WHERE id=$1 FOR UPDATE", [id])
    )[0];
    if (!row) throw new Invalid("找不到该申请");
    return row;
  }
  async function fund(receipt: Receipt) {
    const { ref, cents } = parseDeposit(receipt);
    return write(async (q, a) => {
      const existing = (
        await q<{ cents: number }>(
          "SELECT cents FROM journal WHERE ref=$1 AND kind='fund'",
          [ref],
        )
      )[0];
      if (existing) {
        if (existing.cents !== cents)
          throw new Invalid("同一入账编号的金额不一致");
        return { ref, credited: false };
      }
      if (a.funded + cents > 100000000)
        throw new Invalid("本地账户已达模拟额度上限");
      await q(
        "UPDATE wallet SET available=available+$1,funded=funded+$1 WHERE id=1",
        [cents],
      );
      await q(
        "INSERT INTO journal(ref,kind,merchant,cents,delta,balance) VALUES($1,'fund','USDC',$2,$2,$3)",
        [ref, cents, a.available + cents],
      );
      return { ref, credited: true };
    });
  }
  function propose(id: string, merchant: string, cents: number) {
    return write(async (q, a) => {
      if (
        typeof id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
        typeof merchant !== "string" ||
        !Object.hasOwn(offers, merchant)
      )
        throw new Invalid("编号无效或商户不在白名单内");
      if (!Number.isSafeInteger(cents) || cents < 1 || cents > LIMIT)
        throw new Invalid("单笔限额为 $500.00，金额须为正整数美分");
      const old = (
        await q<Payment>(`SELECT ${cols} FROM payment WHERE id=$1`, [id])
      )[0];
      if (old) {
        if (old.merchant !== merchant || old.cents !== cents)
          throw new Invalid("申请号已用于其他金额或商户");
        return old;
      }
      if (a.paused) throw new Invalid("卡片已暂停，请先恢复使用");
      return (
        await q<Payment>(
          `INSERT INTO payment(id,merchant,cents,state) VALUES($1,$2,$3,'pending') RETURNING ${cols}`,
          [id, merchant, cents],
        )
      )[0];
    });
  }
  function challenge(id: string, address: Hex) {
    return write(async (q, a) => {
      if (typeof address !== "string" || !isAddress(address))
        throw new Invalid("签名地址无效");
      const p = await get(q, id);
      if (a.paused || p.state !== "pending")
        throw new Invalid("暂时无法授权此申请");
      const nonce = randomUUID(),
        expires = clock() + 120000;
      await q(
        "UPDATE payment SET nonce=$2,expires=$3,challenge_address=$4 WHERE id=$1",
        [id, nonce, expires, address],
      );
      return {
        id,
        merchant: p.merchant,
        cents: p.cents,
        nonce,
        expires,
        address,
      } satisfies Challenge;
    });
  }
  function act(id: string, action: Step, signature?: Hex) {
    return write(async (q, a) => {
      if (!Object.hasOwn(transitions, action)) throw new Invalid("未知操作");
      const p = await get(q, id);
      if (
        (
          await q("SELECT 1 FROM journal WHERE ref=$1 AND kind=$2", [
            id,
            action,
          ])
        ).length
      )
        return { state: p.state, replayed: true };
      const [before, after, d, h, s] = transitions[action];
      if (p.state !== before)
        throw new Invalid("当前状态不支持此操作，请刷新后再试");
      if (action === "approve") {
        if (a.paused) throw new Invalid("卡片已暂停，未冻结资金");
        if (!p.nonce || Number(p.expires) <= clock() || !signature)
          throw new Invalid("请重新发起签名");
        const typed = approval({
          id,
          merchant: p.merchant,
          cents: p.cents,
          address: p.challenge_address,
          nonce: p.nonce,
          expires: Number(p.expires),
        });
        if (
          !(await verifyTypedData({
            ...typed,
            address: p.challenge_address,
            signature,
          }).catch(() => false))
        )
          throw new Invalid("签名与付款申请不符");
        if (a.available < p.cents)
          throw new Invalid("可用余额不足，未冻结资金");
      }
      const delta = d * p.cents;
      await q(
        "UPDATE wallet SET available=available+$1,held=held+$2,settled=settled+$3 WHERE id=1",
        [delta, h * p.cents, s * p.cents],
      );
      await q(
        "UPDATE payment SET state=$2,signer=$3,nonce=NULL,expires=NULL,challenge_address=NULL WHERE id=$1",
        [id, after, action === "approve" ? p.challenge_address : p.signer],
      );
      await q(
        "INSERT INTO journal(ref,kind,merchant,cents,delta,balance) VALUES($1,$2,$3,$4,$5,$6)",
        [id, action, p.merchant, p.cents, delta, a.available + delta],
      );
      return { state: after, replayed: false };
    });
  }
  function view(): Promise<Summary> {
    return db.transaction(async (q) => {
      const a = (await q<Account>(wallet + " FOR SHARE"))[0];
      const payments = await q<Payment>(
        `SELECT ${cols} FROM payment ORDER BY seq DESC`,
      );
      const entries = await q<Entry>(
        "SELECT seq,ref,kind,merchant,cents,delta,balance,stamp FROM journal ORDER BY seq DESC",
      );
      const [{ n }] = await q<{ n: number }>(
        "SELECT count(*)::int AS n FROM journal WHERE verified",
      );
      return { ...a, payments, entries, verified: n };
    });
  }
  // Rebuild independently from the immutable journal + current order states.
  function reconcile() {
    return write(async (q, a) => {
      const [totals] = await q<Account>(`SELECT
    COALESCE(sum(delta),0)::int AS available,
    COALESCE(sum(cents) FILTER(WHERE kind='fund'),0)::int AS funded,
    (SELECT COALESCE(sum(cents),0)::int FROM payment WHERE state='held') AS held,
    (SELECT COALESCE(sum(cents),0)::int FROM payment WHERE state='settled') AS settled FROM journal`);
      const [bad] = await q(
        "SELECT 1 FROM (SELECT sum(delta) OVER(ORDER BY seq) AS running,balance FROM journal) x WHERE running<>balance LIMIT 1",
      );
      if (
        bad ||
        (["available", "held", "settled", "funded"] as const).some(
          (k) => totals[k] !== a[k],
        )
      )
        throw new Error("Ledger mismatch");
      return (
        await q(
          "UPDATE journal SET verified=true WHERE NOT verified RETURNING seq",
        )
      ).length;
    });
  }
  return {
    view,
    propose,
    challenge,
    act,
    fund,
    reconcile,
    pause: (paused: boolean) =>
      write(async (q) => {
        if (typeof paused !== "boolean") throw new Invalid("卡状态无效");
        await q("UPDATE wallet SET paused=$1 WHERE id=1", [paused]);
        return { paused };
      }),
    pending: () =>
      db.transaction(
        async (q) =>
          (
            await q<{ seq: number }>(
              "SELECT seq FROM journal WHERE NOT verified ORDER BY seq DESC LIMIT 1",
            )
          )[0]?.seq,
      ),
    close: () => db.close(),
  };
}
export type Ledger = Awaited<ReturnType<typeof ledger>>;

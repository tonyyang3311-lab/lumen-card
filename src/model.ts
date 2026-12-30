export const offers = {
  "Atlas Cloud": "为开发环境续订云主机",
  "Canvas Pro": "为设计团队购买一个月协作席位",
  "Vector API": "补充本月模型推理额度",
} as const;
export type Merchant = keyof typeof offers;
export type State =
  "pending" | "held" | "declined" | "settled" | "reversed" | "refunded";
export type Step = "approve" | "decline" | "capture" | "reverse" | "refund";
export type Payment = {
  id: string;
  merchant: Merchant;
  cents: number;
  state: State;
  signer: string | null;
};
export type Entry = {
  seq: number;
  ref: string;
  kind: Step | "fund";
  merchant: string;
  cents: number;
  delta: number;
  balance: number;
  stamp: string;
};
export type Account = {
  available: number;
  held: number;
  settled: number;
  funded: number;
  paused: boolean;
};
export type Summary = Account & {
  payments: Payment[];
  entries: Entry[];
  verified: number;
};
export const names: Record<State, string> = {
  pending: "待确认",
  held: "已冻结",
  declined: "已拒绝",
  settled: "已结算",
  reversed: "已撤销",
  refunded: "已退款",
};
export const labels: Record<Entry["kind"], string> = {
  fund: "USDC 入账",
  approve: "授权冻结",
  decline: "拒绝申请",
  capture: "商户结算",
  reverse: "撤销授权",
  refund: "全额退款",
};
export const usd = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    n / 100,
  );
export const LIMIT = 50000;
export function centsFrom(value: string) {
  if (!/^(0|[1-9]\d{0,4})(\.\d{1,2})?$/.test(value)) return 0;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export type Challenge = {
  id: string;
  merchant: string;
  cents: number;
  nonce: string;
  expires: number;
  address: `0x${string}`;
};
export function approval(c: Challenge) {
  return {
    domain: { name: "Lumen Card Sandbox", version: "1", chainId: 31337 },
    types: {
      Approval: [
        { name: "card", type: "string" },
        { name: "order", type: "string" },
        { name: "merchant", type: "string" },
        { name: "usdCents", type: "uint256" },
        { name: "signer", type: "address" },
        { name: "nonce", type: "string" },
        { name: "expiresAt", type: "uint256" },
      ],
    },
    primaryType: "Approval",
    message: {
      card: "demo-4829",
      order: c.id,
      merchant: c.merchant,
      usdCents: BigInt(c.cents),
      signer: c.address,
      nonce: c.nonce,
      expiresAt: BigInt(c.expires),
    },
  } as const;
}
export class Invalid extends Error {}

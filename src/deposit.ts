import {
  decodeEventLog,
  encodeAbiParameters,
  encodeEventTopics,
  keccak256,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { Invalid } from "./model";

const abi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
export const token: Address = "0x0000000000000000000000000000000000001001";
export const vault: Address = "0x0000000000000000000000000000000000004829";
export type Receipt = {
  chainId: number;
  txHash: Hex;
  index: number;
  address: Address;
  topics: [Hex, ...Hex[]];
  data: Hex;
  confirmations: number;
  success: boolean;
};
// Only this local adapter creates logs. The HTTP API never accepts arbitrary receipts.
export function mockTransfer(id: string, cents: number): Receipt {
  if (
    !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
    !Number.isInteger(cents) ||
    cents < 1 ||
    cents > 100000
  )
    throw new Invalid("单次模拟入账范围为 0.01 至 1,000 USDC");
  return {
    chainId: 31337,
    txHash: keccak256(toHex("lumen-demo:" + id)),
    index: 0,
    address: token,
    confirmations: 12,
    success: true,
    topics: encodeEventTopics({
      abi,
      eventName: "Transfer",
      args: { from: "0x0000000000000000000000000000000000000001", to: vault },
    }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "uint256" }], [BigInt(cents) * 10000n]),
  };
}
export function parseDeposit(r: Receipt) {
  if (
    r.chainId !== 31337 ||
    r.address !== token ||
    !r.success ||
    !Number.isSafeInteger(r.confirmations) ||
    r.confirmations < 12 ||
    !/^0x[0-9a-f]{64}$/.test(r.txHash) ||
    !Number.isSafeInteger(r.index) ||
    r.index < 0
  )
    throw new Invalid("回执未确认或网络错误");
  const { args } = decodeEventLog({
    abi,
    data: r.data,
    topics: r.topics,
    strict: true,
  });
  if (
    args.to.toLowerCase() !== vault ||
    args.value <= 0n ||
    args.value % 10000n !== 0n ||
    args.value > 1000000000n
  )
    throw new Invalid("收款地址、精度或金额不符");
  return {
    ref: [r.chainId, r.txHash, r.index].join(":"),
    cents: Number(args.value / 10000n),
  };
}

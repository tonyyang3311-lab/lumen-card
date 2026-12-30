import next from "next";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ledger, type Ledger } from "./ledger";
import { reviewer } from "./review";
import { api } from "./http";
import { approval } from "./model";
import { mockTransfer } from "./deposit";

async function seed(bank: Ledger) {
  if ((await bank.view()).funded) return;
  await bank.fund(mockTransfer("opening", 100000));
  const demo = privateKeyToAccount(generatePrivateKey());
  for (const [id, merchant, cents] of [
    ["sample-1", "Canvas Pro", 1900],
    ["sample-2", "Vector API", 3200],
  ] as const) {
    await bank.propose(id, merchant, cents);
    const challenge = await bank.challenge(id, demo.address);
    await bank.act(
      id,
      "approve",
      await demo.signTypedData(approval(challenge)),
    );
    if (id === "sample-1") await bank.act(id, "capture");
  }
  await bank.fund(mockTransfer("deposit", 30000));
  await bank.propose("sample-3", "Atlas Cloud", 2490);
}
async function main() {
  const port = Number(process.env.PORT || 3311);
  const hostname = process.env.CONTAINER === "1" ? "0.0.0.0" : "127.0.0.1";
  const origin = "http://127.0.0.1:" + port;
  const web = next({ dev: !process.argv.includes("--prod"), hostname, port });
  const bank = await ledger(process.env.DATABASE_URL);
  await seed(bank);
  const review = await reviewer(bank, process.env.REDIS_URL);
  await review.notify();
  await web.prepare();
  const app = api(bank, origin, review.notify);
  const handle = web.getRequestHandler();
  app.use((req, res) => handle(req, res));
  const server = app.listen(port, hostname, () =>
    console.log("Lumen Card • " + origin),
  );
  const stop = () =>
    server.close(async () => {
      await review.close();
      await bank.close();
      await web.close();
      process.exit(0);
    });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

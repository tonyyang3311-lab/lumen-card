import express from "express";
import { mockTransfer } from "./deposit";
import { Invalid, offers, type Step } from "./model";
import type { Ledger } from "./ledger";

export function api(
  bank: Ledger,
  origin: string,
  onChange: () => Promise<unknown>,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    "/api",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      if (
        req.get("host") !== new URL(origin).host ||
        (req.method !== "GET" &&
          (req.get("origin") !== origin || !req.is("application/json")))
      ) {
        res.status(403).json({ error: "仅接受本机演示页面的操作" });
        return;
      }
      next();
    },
    express.json({ limit: "4kb" }),
  );
  app.get("/api/account", async (_req, res) => {
    res.json(await bank.view());
  });
  app.get("/api/statement.csv", async (_req, res) => {
    const rows = (await bank.view()).entries.map((e) => [
      new Date(e.stamp).toISOString(),
      e.ref,
      e.kind,
      e.merchant,
      e.cents,
      e.delta,
      e.balance,
    ]);
    const safe = (v: string | number) =>
      '"' +
      (typeof v === "string" && /^[=+@-]/.test(v) ? "'" : "") +
      String(v).replaceAll('"', '""') +
      '"';
    res
      .attachment("lumen-statement.csv")
      .type("text/csv")
      .send(
        "time_utc,ref,event,merchant,amount_cents,available_delta_cents,available_after_cents\r\n" +
          rows.map((r) => r.map(safe).join(",")).join("\r\n"),
      );
  });
  app.post("/api/agent/propose", async (req, res) => {
    const { id, merchant, cents } = req.body ?? {};
    if (
      Object.keys(req.body ?? {}).some(
        (k) => !["id", "merchant", "cents"].includes(k),
      )
    )
      throw new Invalid("Agent 只能创建申请");
    const payment = await bank.propose(id, merchant, cents);
    res.json({ ...payment, purpose: offers[payment.merchant] });
  });
  app.post("/api/fund", async (req, res) => {
    const { id, cents } = req.body ?? {};
    if (typeof id !== "string") throw new Invalid("入账编号无效");
    const result = await bank.fund(mockTransfer(id, cents));
    await onChange();
    res.json(result);
  });
  app.post("/api/pause", async (req, res) => {
    res.json(await bank.pause(req.body?.paused));
  });
  app.post("/api/payments/:id/challenge", async (req, res) => {
    res.json(await bank.challenge(req.params.id, req.body?.address));
  });
  app.post("/api/payments/:id/:action", async (req, res) => {
    const result = await bank.act(
      req.params.id,
      req.params.action as Step,
      req.body?.signature,
    );
    await onChange();
    res.json(result);
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "请求路径不存在" });
  });
  const failure: express.ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof Invalid) res.status(409).json({ error: err.message });
    else if (err.status === 400 || err.status === 413)
      res.status(err.status).json({ error: "请求格式无效" });
    else {
      console.error("Request failed", err.code ?? err.name);
      res.status(500).json({ error: "请刷新并核对流水后再试" });
    }
  };
  app.use("/api", failure);
  return app;
}

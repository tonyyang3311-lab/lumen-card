import { createInterface } from "node:readline";
import { LIMIT, offers } from "./model";

// Minimal newline-delimited MCP stdio implementation. No HTTP proxy or arbitrary tool dispatch.
const tool = {
  name: "propose_card_payment",
  description:
    "Request human review of a sandbox expense in USD cents. Cannot sign, capture, or refund. Reuse the same id on retries.",
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
      merchant: { type: "string", enum: Object.keys(offers) },
      cents: { type: "integer", minimum: 1, maximum: LIMIT },
    },
    required: ["id", "merchant", "cents"],
    additionalProperties: false,
  },
};
type Request = {
  id?: number | string;
  method: string;
  params?: { name?: string; arguments?: unknown; protocolVersion?: string };
};
export async function dispatch(req: Request, port: number) {
  const id = req.id;
  if (id === undefined) return;
  const result = (v: unknown) => ({ jsonrpc: "2.0", id, result: v });
  const error = (code: number, message: string) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });
  switch (req.method) {
    case "initialize": {
      const v = req.params?.protocolVersion || "";
      return result({
        protocolVersion: [
          "2024-11-05",
          "2025-03-26",
          "2025-06-18",
          "2025-11-25",
        ].includes(v)
          ? v
          : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "lumen-card", version: "0.1.0" },
      });
    }
    case "ping":
      return result({});
    case "tools/list":
      return result({ tools: [tool] });
    case "tools/call": {
      if (req.params?.name !== tool.name)
        return error(-32602, "Only payment proposals are supported");
      const origin = "http://127.0.0.1:" + port;
      try {
        const r = await fetch(origin + "/api/agent/propose", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(req.params.arguments),
          redirect: "error",
          signal: AbortSignal.timeout(3500),
        });
        const p = await r.json();
        const text = r.ok
          ? JSON.stringify({
              id: p.id,
              state: p.state,
              merchant: p.merchant,
              cents: p.cents,
              reviewAt: origin,
            })
          : p.error;
        return result({ content: [{ type: "text", text }], isError: !r.ok });
      } catch {
        return result({
          isError: true,
          content: [
            {
              type: "text",
              text: "Check the local Lumen server. Retry with the original id.",
            },
          ],
        });
      }
    }
    default:
      return error(-32601, "Unknown method");
  }
}
async function run() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    try {
      const r = await dispatch(
        JSON.parse(line),
        Number(process.env.PORT || 3311),
      );
      if (r) process.stdout.write(JSON.stringify(r) + "\n");
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }) + "\n",
      );
    }
  }
}
if (
  process.argv[1]?.endsWith("/agent.ts") ||
  process.argv[1]?.endsWith("\\agent.ts")
)
  void run();

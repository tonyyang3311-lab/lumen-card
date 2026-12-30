# Lumen Card

**A local Web3 card sandbox with a human approval step.** An MCP tool proposes a purchase. The browser signs an EIP-712 approval, and the ledger moves USD cents between available, held and settled balances. A simulated ERC-20 transfer funds the account.

这是一个单用户的虚拟卡与账户流水原型。浏览器使用临时钱包完成真实签名，Node.js 在本地验签。链上日志、卡片、商户和资金均为模拟数据。没有连接发卡行、区块链节点或大模型，不需要钱包插件、私钥、助记词或 API Key。

## 两分钟体验

使用 Node.js 22.18 或更高版本，第一次安装依赖需要联网。macOS 也可在项目目录运行 `zsh start-mac.command`。

```sh
npm ci
npm test
npm run build
npm start
```

打开 [http://127.0.0.1:3311](http://127.0.0.1:3311)。默认使用内存中的 PGlite，重启即可恢复样例。开发模式用 `npm run dev`。如端口占用，使用 `PORT=3312 npm start` 并保持工具端口一致。

1. 点击 **Atlas Cloud** 的 $24.90 申请。核对商户、用途和金额后点击 **签名并冻结**。
2. 再次打开这笔订单，选择 **模拟结算**。在 **全部申请** 中打开已结算订单，点击 **全额退款**。
3. 进入 **账户流水**，比对每笔操作的可用余额变化，导出 CSV。金额列以美分计，时间为 UTC。
4. 在总览新增一笔 USDC 入账。暂停卡片，再尝试新建申请。已有冻结仍能撤销或结算。

| Atlas Cloud 示例 | 可用 USD | 授权冻结 USD | 净结算额 USD |
| --- | ---: | ---: | ---: |
| 初始账户，含另两笔样例 | 1,249.00 | 32.00 | 19.00 |
| 签名并冻结 | 1,224.10 | 56.90 | 19.00 |
| 商户结算 | 1,224.10 | 32.00 | 43.90 |
| 全额退款 | 1,249.00 | 32.00 | 19.00 |

## Agent 接入

在已运行服务的项目目录打开另一个终端。下面的调用只会生成待确认申请，页面最多约五秒后自动刷新。重复发送相同编号和内容可验证幂等性。

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"demo","version":"1"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"propose_card_payment","arguments":{"id":"order-001","merchant":"Vector API","cents":1880}}}' \
  | npm run --silent agent
```

支持 stdio 的客户端可使用以下配置。将路径替换为包含 package.json 的项目目录。工具只提供 `propose_card_payment`，不提供签名、结算或退款能力。

```json
{
  "mcpServers": {
    "lumen": {
      "command": "npm",
      "args": ["--prefix", "/absolute/path/to/lumen-card", "run", "--silent", "agent"]
    }
  }
}
```

## 数据与支付状态

```mermaid
stateDiagram-v2
  [*] --> Pending: Agent proposes
  Pending --> Declined: Reject
  Pending --> Held: Verify signature
  Held --> Reversed: Release
  Held --> Settled: Capture
  Settled --> Refunded: Refund
```

- [入账适配器](src/deposit.ts) 构造并解析 ERC-20 Transfer 事件。校验本地链 ID、模拟代币合约、收款地址、交易状态与确认数。用链 ID、交易哈希和日志序号去重。6 位代币精度按 1:1 换成整数美分，无法整除的金额拒绝记账。
- [签名数据](src/model.ts) 包含卡标识、申请号、商户、金额、地址、一次性随机值和两分钟有效期。浏览器签名前比对申请，服务端从锁定的数据库记录重建签名数据。
- [账本](src/ledger.ts) 在事务中先锁账户，再检查订单状态，更新余额并追加流水。数据库要求可用余额、冻结额、净结算额非负，三者相加等于累计入账。单笔限额为 $500，每笔模拟入账最多 1,000 USDC。
- [核对任务](src/review.ts) 从流水重新汇总入账、可用余额及逐笔结余，从订单重算冻结和净结算额。默认同步执行。启用 Redis 时，BullMQ 异步执行并退避重试，服务启动及每三秒扫描未核对流水。队列不承担资金记账。

## 可选的独立服务

先停止默认实例，再执行以下命令。Compose 只把 Web 端口映射到回环地址，PostgreSQL 数据保存在独立卷中，Redis 仅用于任务调度。

```sh
docker compose config --quiet
docker compose up --build
# 结束体验后保留数据库卷
docker compose down
```

也可提供指向独立演示实例的 `DATABASE_URL` 和 `REDIS_URL`。数据库初始化会创建 wallet、payment 和 journal 表并写入样例。每个环境请单独使用空数据库和 Redis 实例。

## 交付验证

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 24 项自动化测试，覆盖金额精度、重复事件、篡改签名内容、退款、并发争用、HTTP 与 MCP |
| `npm run build` | TypeScript 类型检查和 Next.js 生产构建 |
| `npm run smoke` | 服务运行后另开终端执行。实际拉起 stdio 进程，新建并拒绝一笔演示订单，确认余额不变 |
| `docker compose config --quiet` | 检查服务编排文件 |

[GitHub Actions](.github/workflows/ci.yml) 定义两次测试，一次使用内嵌数据库，一次使用空的 PostgreSQL 17 和 Redis 8 服务。手动运行第二种测试时，指定 `TEST_DATABASE_URL` 和 `TEST_REDIS_URL`，每次使用新的空测试库。测试代码不会清空数据库。

## Scope and trust boundaries

The only wallet key used for an interactive approval is generated in the browser for that action and discarded. This demonstrates proof of possession and message integrity. There is no enrolled cardholder identity. A local caller can request its own challenge. The local HTTP API combines the customer, merchant and funding simulators, and the MCP tool is a limited interface, not an access-control boundary. Keep the service on loopback.

There is no live blockchain, stablecoin transfer, payment network, bank account, card number or automated spending. The journal is a single-account teaching model. A live implementation would need authenticated users, delegated authorization, issuer callbacks, trusted chain ingestion with reorg handling, and independent settlement reconciliation.

AI tools assisted with implementation and test design. The [test suite](tests/ledger.test.ts) checks balances and persisted state independently of the UI.

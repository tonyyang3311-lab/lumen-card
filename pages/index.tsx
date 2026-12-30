import Head from "next/head";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CirclePause,
  CirclePlay,
  Cloud,
  Nfc,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import {
  approval,
  centsFrom,
  labels,
  LIMIT,
  names,
  offers,
  usd,
  type Challenge,
  type Merchant,
  type Payment,
  type Step,
  type Summary,
} from "../src/model";
type Modal = "fund" | "new" | Payment;
function Brand() {
  return (
    <span className="brand">
      <b aria-hidden>
        <i />
        <i />
        <i />
      </b>
      Lumen
    </span>
  );
}
function Card({ paused }: { paused: boolean }) {
  return (
    <div
      className={"card" + (paused ? " frozen" : "")}
      aria-label="虚拟卡 尾号 4829"
    >
      <svg
        className="wave"
        aria-hidden
        viewBox="0 0 400 236"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="thread" x1="0" y1="1" x2=".95" y2=".02">
            <stop stopColor="#9379ff" />
            <stop offset=".55" stopColor="#e3dbff" />
            <stop offset="1" stopColor="#fbf3ff" />
          </linearGradient>
        </defs>
        {Array.from({ length: 54 }, (_, i) => (
          <path
            key={i}
            fill="none"
            stroke="url(#thread)"
            strokeWidth=".85"
            opacity={0.25 + i / 100}
            d={`M${-55 + i * 3} 280 C ${280 + i * 3} ${230 - i * 5}, ${205 - i * 2} ${60 + i * 3}, ${445} ${-56 + i * 3.25}`}
          />
        ))}
      </svg>
      <div className="row">
        <Brand />
        <Nfc size={26} />
      </div>
      <div className="number">••••　••••　••••　4829</div>
      <div className="row">
        <span>VIRTUAL　/　USD</span>
        <span>{paused ? "PAUSED" : "DEMO"}</span>
      </div>
    </div>
  );
}
function Logo({ name }: { name: string }) {
  const Icon =
    name === "Atlas Cloud"
      ? Cloud
      : name === "Canvas Pro"
        ? Layers
        : name === "Vector API"
          ? Cpu
          : ArrowDownLeft;
  return (
    <span className={"logo " + name.split(" ")[0]}>
      <Icon size={20} />
    </span>
  );
}
async function api<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const v = await r.json();
  if (!r.ok) throw new Error(v.error || "操作失败，请稍后重试");
  return v;
}
function Dialog({
  close,
  children,
}: {
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <button className="icon close" aria-label="关闭" onClick={close}>
        <X size={19} />
      </button>
      {children}
    </dialog>
  );
}
export default function Home() {
  const [data, setData] = useState<Summary>(),
    [modal, setModal] = useState<Modal>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [amount, setAmount] = useState(""),
    [merchant, setMerchant] = useState<Merchant>("Atlas Cloud"),
    [statement, setStatement] = useState(false),
    [hidden, setHidden] = useState(false),
    [history, setHistory] = useState(false);
  const key = useRef("");
  const latest = useRef(0);
  async function refresh() {
    const request = ++latest.current;
    const v = await api<Summary>("account");
    if (request === latest.current) setData(v);
  }
  useEffect(() => {
    refresh().catch(() => setError("无法读取账户，请刷新重试"));
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3300);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!data || data.verified === data.entries.length || busy) return;
    const timer = setTimeout(() => refresh().catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, [data, busy]);
  useEffect(() => {
    if (modal || busy) return;
    const update = () => {
      if (!document.hidden) void refresh().catch(() => {});
    };
    window.addEventListener("focus", update);
    const tick = setInterval(update, 5000);
    return () => {
      window.removeEventListener("focus", update);
      clearInterval(tick);
    };
  }, [modal, busy]);
  function open(m: Modal) {
    key.current = crypto.randomUUID();
    setError("");
    setAmount(m === "fund" ? "100.00" : "24.90");
    setMerchant("Atlas Cloud");
    setModal(m);
  }
  function close() {
    if (!busy) {
      setError("");
      setModal(undefined);
    }
  }
  async function perform(task: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
      await refresh();
      setModal(undefined);
      setNotice(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成，请核对流水");
    } finally {
      setBusy(false);
    }
  }
  async function act(p: Payment, action: Step) {
    const path = "payments/" + p.id + "/";
    let signature: string | undefined;
    if (action === "approve") {
      const { privateKeyToAccount, generatePrivateKey } =
        await import("viem/accounts");
      const wallet = privateKeyToAccount(generatePrivateKey());
      const c = await api<Challenge>(path + "challenge", {
        address: wallet.address,
      });
      if (
        c.address !== wallet.address ||
        c.id !== p.id ||
        c.cents !== p.cents ||
        c.merchant !== p.merchant ||
        c.expires <= Date.now()
      )
        throw new Error("申请内容已变更，请重新核对");
      signature = await wallet.signTypedData(approval(c));
    }
    await api(path + action, { signature });
  }
  function step(p: Payment, action: Step, title: string, secondary = false) {
    return (
      <button
        disabled={busy || (action === "approve" && data?.paused)}
        className={secondary ? "outline" : "primary"}
        onClick={() => perform(() => act(p, action), labels[action] + "成功")}
      >
        {title}
      </button>
    );
  }
  const chosen = typeof modal === "object" ? modal : undefined;
  const cash = (n: number) => (hidden ? "••••••" : usd(n));
  const active =
    data?.payments.filter((p) => p.state === "pending" || p.state === "held") ??
    [];
  const list = history ? (data?.payments ?? []) : active;
  const cents = centsFrom(amount);
  const funding = modal === "fund";
  return (
    <>
      <Head>
        <title>Lumen · Web3 虚拟卡</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <header>
        <div className="wrap bar">
          <Brand />
          <nav>
            {["账户总览", "账户流水"].map((t, i) => (
              <button
                key={t}
                className={Number(statement) === i ? "on" : ""}
                onClick={() => {
                  setStatement(!!i);
                  setError("");
                }}
              >
                {t}
              </button>
            ))}
          </nav>
          <span className="local">
            <i />
            本地沙盒
          </span>
        </div>
      </header>
      <main className="wrap">
        {error && !modal && (
          <p className="error" role="alert">
            {error}{" "}
            <button onClick={() => perform(refresh, "已更新")}>刷新</button>
          </p>
        )}
        {!data && !error && <p className="loading">正在读取账户…</p>}
        {data && (
          <>
            {!statement && (
              <>
                <section className="hero">
                  <div className="balance">
                    <div className="line muted">
                      可用余额 <span className="currency">USD</span>
                      <button
                        className="icon"
                        aria-label="切换余额显示"
                        onClick={() => setHidden(!hidden)}
                      >
                        {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    <h1>{cash(data.available)}</h1>
                    <div className="values">
                      <div>
                        授权冻结<strong>{cash(data.held)}</strong>
                      </div>
                      <div>
                        净结算额<strong>{cash(data.settled)}</strong>
                      </div>
                      <div>
                        累计入账<strong>{cash(data.funded)}</strong>
                      </div>
                    </div>
                    <div className="actions">
                      <button className="primary" onClick={() => open("fund")}>
                        <Plus size={18} />
                        USDC 入账
                      </button>
                      <button
                        className="outline"
                        disabled={busy}
                        onClick={() =>
                          perform(
                            () => api("pause", { paused: !data.paused }),
                            data.paused
                              ? "卡片已恢复"
                              : "已暂停新授权，已有冻结仍可处理",
                          )
                        }
                      >
                        {data.paused ? (
                          <CirclePlay size={17} />
                        ) : (
                          <CirclePause size={17} />
                        )}
                        {data.paused ? "恢复卡片" : "暂停卡片"}
                      </button>
                    </div>
                  </div>
                  <div className="plastic">
                    <Card paused={data.paused} />
                    <div className="row under">
                      <span className={data.paused ? "muted" : "ok"}>
                        <i />
                        {data.paused ? "已暂停" : "使用中"}
                      </span>
                      <span>单笔限额 {usd(LIMIT)}</span>
                    </div>
                  </div>
                </section>
                <div className="panels">
                  <section className="panel">
                    <div className="row">
                      <h2>
                        <Sparkles size={19} />
                        Agent 付款
                      </h2>
                      <button
                        disabled={data.paused}
                        className="link"
                        onClick={() => open("new")}
                      >
                        <Plus size={16} />
                        新建申请
                      </button>
                    </div>
                    <div className="tabs">
                      <button
                        className={!history ? "selected" : ""}
                        onClick={() => setHistory(false)}
                      >
                        待处理 {active.length}
                      </button>
                      <button
                        className={history ? "selected" : ""}
                        onClick={() => setHistory(true)}
                      >
                        全部申请
                      </button>
                    </div>
                    {list.length === 0 && (
                      <p className="empty">
                        <Check size={18} />
                        目前没有待处理的付款
                      </p>
                    )}
                    {list.map((p) => (
                      <button
                        className="item payment"
                        key={p.id}
                        onClick={() => open(p)}
                      >
                        <Logo name={p.merchant} />
                        <span className="desc">
                          <strong>{p.merchant}</strong>
                          <small>{offers[p.merchant]}</small>
                        </span>
                        <span className="right">
                          <strong>{cash(p.cents)}</strong>
                          <small className={"tag " + p.state}>
                            {names[p.state]}
                          </small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </section>
                </div>
              </>
            )}
            <section className={"panel entries" + (statement ? " full" : "")}>
              <div className="row">
                <h2>
                  <FileText size={19} />
                  {statement ? "账户流水" : "最近流水"}
                </h2>
                {statement ? (
                  <a className="link" href="/api/statement.csv" download>
                    <Download size={16} />
                    导出 CSV
                  </a>
                ) : (
                  <button className="link" onClick={() => setStatement(true)}>
                    查看全部 <ArrowRight size={15} />
                  </button>
                )}
              </div>
              {statement && (
                <p className="muted">
                  按发生时间倒序排列。金额显示本次操作对可用余额的影响。
                </p>
              )}
              {(statement ? data.entries : data.entries.slice(0, 4)).map(
                (e) => (
                  <div className="item entry" key={e.seq}>
                    <Logo name={e.merchant} />
                    <span className="desc">
                      <strong>
                        {e.kind === "fund" ? "USDC 入账" : e.merchant}
                      </strong>
                      <small>
                        {e.kind === "fund"
                          ? "模拟转入"
                          : labels[e.kind] +
                            (e.delta === 0 ? " " + cash(e.cents) : "")}{" "}
                        ·{" "}
                        {new Date(e.stamp).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                        })}
                      </small>
                      {statement && <small className="ref">{e.ref}</small>}
                    </span>
                    {statement && (
                      <span className="extra">交易金额 {cash(e.cents)}</span>
                    )}
                    <span className="right">
                      <strong className={e.delta > 0 ? "ok" : ""}>
                        {!hidden && e.delta > 0 ? "+" : ""}
                        {e.delta === 0 ? (
                          <small>余额不变</small>
                        ) : (
                          cash(e.delta)
                        )}
                      </strong>
                      {statement && <small>余额 {cash(e.balance)}</small>}
                    </span>
                  </div>
                ),
              )}
            </section>
            <footer>
              <span>
                <ShieldCheck size={16} />
                模拟账户 · 无真实发卡或资金转移
              </span>
              <button
                onClick={() => perform(refresh, "已更新账户")}
                disabled={busy}
              >
                <RefreshCw size={14} />
                {data.verified === data.entries.length
                  ? "流水已核对"
                  : "对账中"}{" "}
                {data.verified}/{data.entries.length}
              </button>
            </footer>
          </>
        )}
      </main>
      {modal && data && (
        <Dialog close={close}>
          {chosen ? (
            <>
              <Logo name={chosen.merchant} />
              <h2>{chosen.merchant}</h2>
              <h3>{usd(chosen.cents)}</h3>
              <p>{offers[chosen.merchant]}</p>
              <div className="info">
                <div className="row">
                  支付状态 <b>{names[chosen.state]}</b>
                </div>
                <div className="row">
                  付款卡片 <b>•••• 4829</b>
                </div>
                <div className="row">
                  申请号 <b className="ref">{chosen.id}</b>
                </div>
                {chosen.signer && (
                  <div className="row">
                    签名地址{" "}
                    <b title={chosen.signer}>
                      {chosen.signer.slice(0, 8)}…{chosen.signer.slice(-6)}
                    </b>
                  </div>
                )}
              </div>
              {chosen.state === "pending" && (
                <>
                  <p>
                    {data.paused
                      ? "卡片已暂停，请先恢复使用。"
                      : "确认后用浏览器临时钱包签署 EIP-712 授权，资金先冻结，商户结算时不再扣减可用余额。"}
                  </p>
                  <div className="actions">
                    {step(chosen, "decline", "拒绝", true)}
                    {step(chosen, "approve", "签名并冻结")}
                  </div>
                </>
              )}
              {chosen.state === "held" && (
                <>
                  <p>撤销将释放冻结金额。结算将这笔冻结转为已消费。</p>
                  <div className="actions">
                    {step(chosen, "reverse", "撤销授权", true)}
                    {step(chosen, "capture", "模拟结算")}
                  </div>
                </>
              )}
              {chosen.state === "settled" && (
                <div className="actions">
                  {step(chosen, "refund", "全额退款")}
                </div>
              )}
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                perform(
                  () =>
                    funding
                      ? api("fund", { cents, id: key.current })
                      : api("agent/propose", {
                          id: key.current,
                          cents,
                          merchant,
                        }),
                  funding ? "模拟 USDC 已到账" : "申请已提交，尚未扣款",
                );
                setHistory(false);
              }}
            >
              <div className="symbol">
                {funding ? <Wallet /> : <Sparkles />}
              </div>
              <h2>{funding ? "USDC 模拟入账" : "新建 Agent 申请"}</h2>
              <p>
                {funding
                  ? "本地生成 ERC-20 转账回执，按 1 USDC = 1 USD 记账。请勿转入真实资产。"
                  : "模拟 Agent 只能提交申请。只有持卡人确认后才会冻结余额。"}
              </p>
              {!funding && (
                <label>
                  商户
                  <select
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value as Merchant)}
                  >
                    {Object.keys(offers).map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                {funding ? "入账数量 (USDC)" : "申请金额 (USD)"}
                <input
                  inputMode="decimal"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <small>
                {funding
                  ? "单次最多 1,000 USDC，精确至 0.01"
                  : "单笔上限 $500.00，精确至美分"}
              </small>
              <div className="actions">
                <button
                  className="primary"
                  disabled={
                    busy || cents < 1 || cents > (funding ? 100000 : LIMIT)
                  }
                >
                  {funding ? "确认模拟入账" : "提交申请"}
                  <ArrowUpRight size={17} />
                </button>
              </div>
            </form>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
      {notice && (
        <div role="status" className="toast">
          <Check size={18} />
          {notice}
        </div>
      )}
    </>
  );
}

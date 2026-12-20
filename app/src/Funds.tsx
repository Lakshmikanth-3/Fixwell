import { type FormEvent, useEffect, useState } from "react";

import {
  type AssetReport,
  assetReport,
  attestation,
  type Balance,
  burnArguments,
  depositAddress,
  parseUnits,
} from "@fixwell/client";
import { client, net, signerFor } from "./session.ts";
import { type Holder, useApp } from "./state.ts";
import { amount as money, Copy, eur, Field, Segmented, Stat, usd } from "./ui.tsx";

type Code = "usdc" | "eurc";

type Tab = "deposit" | "withdraw" | "cctp";
const TABS: { value: Tab; text: string }[] = [
  { value: "deposit", text: "Deposit" },
  { value: "withdraw", text: "Withdraw" },
  { value: "cctp", text: "From another chain" },
];

export function Funds({ holder, start }: { holder: Holder; start: Tab }) {
  const [tab, setTab] = useState<Tab>(start);
  return (
    <section className="box" id="funds">
      <h2>Balances in Fixwell</h2>
      <div className="stats">
        <Stat label="Free USDC" note="for margin and delivery">
          {money(holder.balance.usdc)}
        </Stat>
        <Stat label="Free EURC" note="for delivery">
          {money(holder.balance.eurc)}
        </Stat>
      </div>
      <Segmented<Tab> label="Move funds" value={tab} options={TABS} onChange={setTab} />
      {tab === "deposit" && <Deposit holder={holder} />}
      {tab === "withdraw" && <Withdraw holder={holder} />}
      {tab === "cctp" && <Cctp holder={holder} />}
      <Issuers />
    </section>
  );
}

function AmountFields(props: {
  code: Code;
  amount: string;
  onCode: (code: Code) => void;
  onAmount: (amount: string) => void;
}) {
  return (
    <div className="pair">
      <Field label="Amount">
        <input
          inputMode="decimal"
          required
          value={props.amount}
          onChange={(e) => props.onAmount(e.target.value)}
        />
      </Field>
      <Field label="Currency">
        <select value={props.code} onChange={(e) => props.onCode(e.target.value as Code)}>
          <option value="usdc">USDC</option>
          <option value="eurc">EURC</option>
        </select>
      </Field>
    </div>
  );
}

function Deposit({ holder }: { holder: Holder }) {
  const { busy, run } = useApp();
  const [code, setCode] = useState<Code>("usdc");
  const [amount, setAmount] = useState("");
  const [wallet, setWallet] = useState<Balance>();
  const { address } = holder.session;

  useEffect(() => {
    let current = true;
    void (async () => {
      const [usdc, eurc] = await Promise.all([
        client.tokenBalance(net.usdc.contract, address),
        client.tokenBalance(net.eurc.contract, address),
      ]);
      if (current) setWallet({ usdc, eurc });
    })().catch(() => undefined); // Only a hint, so a failed read stays silent.
    return () => {
      current = false;
    };
  }, [address, holder.balance]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run("Depositing", "Deposit credited", async () =>
      client.deposit(signerFor(holder.session), net[code].contract, holder.id, parseUnits(amount)),
    );
    if (ok) setAmount("");
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <AmountFields code={code} amount={amount} onCode={setCode} onAmount={setAmount} />
      {wallet && (
        <p className="hint">
          In your wallet: {usd(wallet.usdc)}, {eur(wallet.eurc)}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Deposit
      </button>
      <p className="hint">
        Your own deposit address, for transfers from elsewhere. Our keeper has to credit them, and
        it does not run permanently for this demo. Use the button above for immediate credit.
      </p>
      <Copy text={depositAddress(net.contract, holder.id)} />
    </form>
  );
}

function Withdraw({ holder }: { holder: Holder }) {
  const { busy, run } = useApp();
  const [code, setCode] = useState<Code>("usdc");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState(holder.session.address);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run("Withdrawing", "Withdrawal sent", async () =>
      client.withdraw(signerFor(holder.session), holder.key!, {
        account: holder.id,
        token: net[code].contract,
        to: to.trim(),
        amount: parseUnits(amount),
      }),
    );
    if (ok) setAmount("");
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <AmountFields code={code} amount={amount} onCode={setCode} onAmount={setAmount} />
      <Field label="To" hint="The receiver needs a trustline for the currency.">
        <input required value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} />
      </Field>
      <button type="submit" disabled={busy || !holder.key}>
        Withdraw
      </button>
    </form>
  );
}

const IRIS_URL = "https://iris-api-sandbox.circle.com";
/** CCTP domain numbers. */
const SOURCE_CHAINS = {
  26: "Arc Testnet",
  0: "Ethereum Sepolia",
  6: "Base Sepolia",
  3: "Arbitrum Sepolia",
};

function Cctp({ holder }: { holder: Holder }) {
  const { busy, run } = useApp();
  const [hash, setHash] = useState("");
  const [domain, setDomain] = useState("26");
  const burn = burnArguments(net.contract, holder.id);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run("Completing the transfer", "Transfer credited", async () => {
      const attested = await attestation(IRIS_URL, Number(domain), hash.trim());
      if (!attested) throw new Error("Circle has not attested this burn yet. Try again shortly.");
      const { message, attestation: signature } = attested;
      return client.depositCctp(signerFor(holder.session), message, signature);
    });
    if (ok) setHash("");
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <p className="hint">
        On the other chain, call <code>depositForBurnWithHook</code> on Circle&apos;s
        TokenMessengerV2 with these values. Only Fixwell can complete that transfer, and only into
        your account.
      </p>
      <dl className="values">
        <dt>destinationDomain</dt>
        <dd>{burn.destinationDomain}</dd>
        <dt>mintRecipient</dt>
        <dd>
          <Copy text={burn.mintRecipient} />
        </dd>
        <dt>destinationCaller</dt>
        <dd>
          <Copy text={burn.destinationCaller} />
        </dd>
        <dt>minFinalityThreshold</dt>
        <dd>{burn.minFinalityThreshold}</dd>
        <dt>hookData</dt>
        <dd>
          <Copy text={burn.hookData} />
        </dd>
      </dl>
      <Field label="Sent from">
        <select value={domain} onChange={(e) => setDomain(e.target.value)}>
          {Object.entries(SOURCE_CHAINS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Burn transaction">
        <input
          required
          placeholder="0x…"
          pattern="\s*0x[0-9a-fA-F]{64}\s*"
          value={hash}
          onChange={(e) => setHash(e.target.value)}
        />
      </Field>
      <button type="submit" disabled={busy}>
        Complete transfer
      </button>
    </form>
  );
}

/** What each currency's issuer could do to a holder. */
function Issuers() {
  const [reports, setReports] = useState<AssetReport[]>([]);
  useEffect(() => {
    void Promise.all([assetReport(net, net.usdc), assetReport(net, net.eurc)]).then(
      setReports,
      () => undefined,
    );
  }, []);
  return reports.map((r) => {
    const powers = [
      r.authRequired && "must approve each holder",
      r.authRevocable && "can freeze balances",
      r.clawback && "can take tokens back",
    ].filter((p) => p !== false);
    return (
      <p key={r.code} className="hint">
        The {r.code} issuer <code>{r.issuer.slice(0, 6)}…</code>{" "}
        {powers.length > 0
          ? powers.join(", ")
          : "does not require approval and cannot freeze or take back balances"}
        .
      </p>
    );
  });
}

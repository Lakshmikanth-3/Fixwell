import type { Session } from "./session.ts";

export function Welcome(props: {
  session: Session | undefined;
  checked: boolean;
  busy: boolean;
  onDemo: () => void;
  onRegister: (session: Session) => void;
}) {
  const { session, busy } = props;
  if (session && !props.checked) return <p className="empty">Looking up your account…</p>;
  return (
    <section className="welcome">
      <h1>Know today what your euros will cost next month</h1>
      <p>
        Lock a USDC/EURC rate with a counterparty. Both sides post margin, the contract records the
        market rate at the agreed time, and the two currencies change hands together.
      </p>
      {session ? (
        <>
          <button type="button" onClick={() => props.onRegister(session)} disabled={busy}>
            Open a Fixwell account
          </button>
          <p className="hint">
            This creates a post-quantum ML-DSA key in this browser. Every trade, withdrawal and
            settlement needs its signature.
          </p>
        </>
      ) : (
        <>
          <button type="button" onClick={props.onDemo} disabled={busy}>
            Try it with two demo companies
          </button>
          <p className="hint">
            Takes about a minute. You get an importer and an exporter with test money, and switch
            between them at the top right.
          </p>
        </>
      )}
    </section>
  );
}

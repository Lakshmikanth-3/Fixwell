import type { Session } from "./session.ts";

/** For a connected wallet that has no Fixwell account yet. */
export function Welcome(props: {
  session: Session;
  checked: boolean;
  busy: boolean;
  onRegister: (session: Session) => void;
}) {
  const { session, checked, busy, onRegister } = props;
  if (!checked) return <p className="empty">Looking up your account…</p>;
  return (
    <section className="box welcome">
      <h1>Open your account</h1>
      <p>
        This creates a post-quantum ML-DSA key in this browser. Every trade, withdrawal and
        settlement needs its signature.
      </p>
      <button type="button" onClick={() => onRegister(session)} disabled={busy}>
        Open a Fixwell account
      </button>
    </section>
  );
}

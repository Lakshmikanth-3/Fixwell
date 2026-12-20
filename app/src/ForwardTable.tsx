import type { Forward, Side } from "@fixwell/client";
import { Badge, eur, rate, sideVerb, STATUS } from "./ui.tsx";

/** `side` is given for the reader's own forwards. */
type Row = { id: bigint; forward: Forward; side?: Side };

export function ForwardTable({ forwards }: { forwards: Row[] }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Forward</th>
            <th>Amount</th>
            <th>Agreed rate</th>
            <th>Fixing</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {forwards.map(({ id, forward: f, side }) => (
            <tr key={id}>
              <td>{id.toString()}</td>
              <td>
                {side !== undefined && `${sideVerb(side)} `}
                {eur(f.terms.notional)}
              </td>
              <td>{rate(f.terms.rate)}</td>
              <td>{f.fixing[0] ? rate(f.fixing[0].price.rate) : "None"}</td>
              <td>
                <Badge tone={STATUS[f.status].tone}>{STATUS[f.status].text}</Badge>
              </td>
              <td>
                <a href={`#/proof/${id}`}>Proof</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

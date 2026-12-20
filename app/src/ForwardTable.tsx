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
            <th>Status</th>
            <th>Amount</th>
            <th className="wide-only">Agreed rate</th>
            <th className="wide-only">Fixing</th>
          </tr>
        </thead>
        <tbody>
          {forwards.map(({ id, forward: f, side }) => (
            <tr key={id}>
              <td>
                <a href={`#/proof/${id}`}>{id.toString()}</a>
              </td>
              <td>
                <Badge tone={STATUS[f.status].tone}>{STATUS[f.status].text}</Badge>
              </td>
              <td>
                {side !== undefined && `${sideVerb(side)} `}
                {eur(f.terms.notional)}
                <span className="phone-only limit">
                  Rate {rate(f.terms.rate)}
                  {f.fixing[0] && `, fixed ${rate(f.fixing[0].price.rate)}`}
                </span>
              </td>
              <td className="wide-only">{rate(f.terms.rate)}</td>
              <td className="wide-only">{f.fixing[0] ? rate(f.fixing[0].price.rate) : "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { formatPercent, lineTotal } from "@/lib/invoice-math";
import { formatCents } from "@/lib/money";

type Props = {
  invoice: {
    number: number;
    status: string;
    createdAt: Date;
    sentAt: Date | null;
    paidAt: Date | null;
    dueAt?: Date | null;
    taxRateMilli: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
  };
  lines: { id: number; description: string; quantity: number; unitCents: number; taxable: boolean }[];
  business: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    logoUrl: string | null;
    timezone: string;
  };
  client: { name: string; billingAddress: string | null; email: string | null } | undefined;
  serviceAddress: string | null;
  serviceDate: Date | null;
  // Estimates reuse this view.
  docTitle?: string;
  statusText?: string;
  statusClass?: string;
  note?: string | null;
  depositCents?: number;
  photoIds?: number[];
  photoSuffix?: string;
  toLabel?: string;
};

export const STATUS_LABELS: Record<string, string> = {
  draft: "Not sent",
  sent: "Unpaid",
  paid: "Paid",
  void: "Void",
};

// The invoice as the client sees it. Used on owner and client pages.
export default function InvoiceView(p: Props) {
  const date = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: p.business.timezone });
  const status = p.invoice.status;
  return (
    <article className="invoice">
      <div className="inv-head">
        <div>
          {p.business.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.business.logoUrl} alt="" style={{ maxHeight: 64, maxWidth: 200, display: "block", marginBottom: 12 }} />
          )}
          <strong>{p.business.name}</strong>
          {p.business.address && <div>{p.business.address}</div>}
          {p.business.phone && <div>{p.business.phone}</div>}
          {p.business.email && <div>{p.business.email}</div>}
        </div>
        <div>
          <div className="inv-title">
            {p.docTitle ?? "Invoice"} {p.invoice.number}
          </div>
          <dl className="inv-meta">
            <dt>Date</dt>
            <dd>{date(p.invoice.sentAt ?? p.invoice.createdAt)}</dd>
            {status === "sent" && p.invoice.dueAt && (
              <>
                <dt>Due</dt>
                <dd>{date(p.invoice.dueAt)}</dd>
              </>
            )}
            <dt>Status</dt>
            <dd>
              <span className={`state ${p.statusClass ?? (status === "sent" ? "opened" : status === "draft" ? "not_sent" : status)}`}>
                {p.statusText ?? STATUS_LABELS[status]}
                {!p.statusText && p.invoice.paidAt && ` ${date(p.invoice.paidAt)}`}
              </span>
            </dd>
          </dl>
        </div>
      </div>

      <div className="billto">
        <span className="label">{p.toLabel ?? "Bill to"}</span>
        <strong>{p.client?.name}</strong>
        {p.client?.billingAddress && <div>{p.client.billingAddress}</div>}
        {p.serviceAddress && (
          <div className="muted">
            Service at {p.serviceAddress}
            {p.serviceDate && ` on ${date(p.serviceDate)}`}
          </div>
        )}
      </div>

      <table>
        <thead>
          <tr>
            <th>Description</th>
            <th className="num hide-sm">Qty</th>
            <th className="money hide-sm">Price</th>
            <th className="money">Amount</th>
          </tr>
        </thead>
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.description}
                {!l.taxable && p.invoice.taxRateMilli > 0 && <span className="muted"> (no tax)</span>}
                {l.quantity > 1 && (
                  <span className="each">
                    {l.quantity} &times; {formatCents(l.unitCents)}
                  </span>
                )}
              </td>
              <td className="num hide-sm">{l.quantity}</td>
              <td className="money hide-sm">{l.unitCents === 0 ? <span className="error">needs price</span> : formatCents(l.unitCents)}</td>
              <td className="money">{formatCents(lineTotal(l))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        <dt>Subtotal</dt>
        <dd>{formatCents(p.invoice.subtotalCents)}</dd>
        {p.invoice.taxRateMilli > 0 && (
          <>
            <dt>Sales tax ({formatPercent(p.invoice.taxRateMilli)})</dt>
            <dd>{formatCents(p.invoice.taxCents)}</dd>
          </>
        )}
        <dt className="grand">Total</dt>
        <dd className="grand">{formatCents(p.invoice.totalCents)}</dd>
        {!!p.depositCents && (
          <>
            <dt>Deposit to start</dt>
            <dd>{formatCents(p.depositCents)}</dd>
          </>
        )}
      </dl>
      {p.note && <p className="doc-note">{p.note}</p>}
      {p.photoIds && p.photoIds.length > 0 && (
        <ul className="photo-strip doc-photos" aria-label="Photos">
          {p.photoIds.map((id, i) => (
            <li key={id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/photos/${id}${p.photoSuffix ?? ""}`} alt={`Photo ${i + 1}`} />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

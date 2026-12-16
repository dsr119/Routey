import { centsToInput } from "@/lib/money";

type Client = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  billingAddress?: string | null;
  notes?: string | null;
  textInvoices?: boolean;
};

export function ClientFields({ c = {} }: { c?: Client }) {
  return (
    <>
      <label>
        Name
        <input name="name" defaultValue={c.name} required />
      </label>
      <div className="fields">
        <label>
          Email <span className="hint">Invoices go here</span>
          <input name="email" type="email" defaultValue={c.email ?? ""} />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" defaultValue={c.phone ?? ""} />
        </label>
      </div>
      <label className="check" style={{ marginBottom: 16 }}>
        <input type="checkbox" name="textInvoices" defaultChecked={c.textInvoices ?? false} />
        <span>
          Text invoices to this phone too
          <br />
          <span className="hint" style={{ margin: 0 }}>Only if the client agreed to texts</span>
        </span>
      </label>
      <label>
        Billing address <span className="hint">If different from the property</span>
        <input name="billingAddress" defaultValue={c.billingAddress ?? ""} />
      </label>
      <label>
        Notes <span className="hint">Only you see these</span>
        <textarea name="notes" rows={2} defaultValue={c.notes ?? ""} />
      </label>
    </>
  );
}

export const FREQUENCY_LABELS: Record<string, string> = {
  one_time: "One time",
  weekly: "Weekly",
  biweekly: "Every two weeks",
  per_storm: "Each snow storm",
};

type Job = {
  service?: string;
  priceCents?: number;
  taxable?: boolean;
  frequency?: string;
  estimatedMinutes?: number | null;
  urgent?: boolean;
  active?: boolean;
};

export function JobFields({ j, editing = false }: { j?: Job; editing?: boolean }) {
  return (
    <>
      <div className="fields">
        <label>
          Service
          <input name="service" defaultValue={j?.service} placeholder="Mowing" required />
        </label>
        <label className="short">
          Price
          <input
            name="price"
            inputMode="decimal"
            defaultValue={j?.priceCents !== undefined ? centsToInput(j.priceCents) : ""}
            placeholder="45.00"
            required
          />
        </label>
      </div>
      <div className="fields">
        <label>
          How often
          <select name="frequency" defaultValue={j?.frequency ?? "weekly"}>
            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="short">
          Est. minutes
          <input
            name="estimatedMinutes"
            inputMode="numeric"
            defaultValue={j?.estimatedMinutes ?? ""}
          />
        </label>
      </div>
      <div className="row" style={{ marginBottom: 12, gap: "0 24px" }}>
        <label className="check">
          <input type="checkbox" name="taxable" defaultChecked={j?.taxable ?? true} />
          Charge sales tax
        </label>
        <label className="check">
          <input type="checkbox" name="urgent" defaultChecked={j?.urgent ?? false} />
          Urgent
        </label>
        {editing && (
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={j?.active ?? true} />
            Active
          </label>
        )}
      </div>
    </>
  );
}

import { WEEKDAYS } from "@/lib/schedule-rules";
import { centsToInput } from "@/lib/money";

type Client = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  billingAddress?: string | null;
  notes?: string | null;
  textInvoices?: boolean;
  tags?: string[];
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
        Tags <span className="hint">Comma between, like hoa, salt</span>
        <input name="tags" defaultValue={c.tags?.join(", ") ?? ""} />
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
  crewId?: number | null;
  weekday?: number | null;
  startsOn?: string | null;
  endsOn?: string | null;
  days?: number;
  tags?: string[];
};

export function JobFields({
  j,
  editing = false,
  crews = [],
}: {
  j?: Job;
  editing?: boolean;
  crews?: { id: number; name: string }[];
}) {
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
      <fieldset className="plainset">
        <legend>Schedule</legend>
        <p className="hint">
          With a crew picked, weekly and every-two-weeks jobs go on that crew&apos;s route by themselves. One-time
          jobs go on the start day, for as many days as the job takes.
        </p>
        <div className="fields">
          <label>
            Crew
            <select name="crewId" defaultValue={j?.crewId ? String(j.crewId) : ""}>
              <option value="">Not set</option>
              {crews.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Day of the week
            <select name="weekday" defaultValue={j?.weekday != null ? String(j.weekday) : ""}>
              <option value="">Not set</option>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="fields">
          <label>
            Starts
            <input type="date" name="startsOn" defaultValue={j?.startsOn ?? ""} />
          </label>
          <label>
            Ends <span className="hint">Optional</span>
            <input type="date" name="endsOn" defaultValue={j?.endsOn ?? ""} />
          </label>
          <label className="short">
            Days
            <input name="days" inputMode="numeric" defaultValue={j?.days ?? 1} />
          </label>
        </div>
      </fieldset>
      <label>
        Tags <span className="hint">Comma between</span>
        <input name="tags" defaultValue={j?.tags?.join(", ") ?? ""} />
      </label>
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

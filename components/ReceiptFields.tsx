import PhotoPicker from "@/components/PhotoPicker";

// Fields shared by the crew's and the owner's receipt forms.
export default function ReceiptFields({
  clients,
  today,
}: {
  clients: { id: number; name: string }[];
  today: string;
}) {
  return (
    <>
      <PhotoPicker label="Photo of the receipt" hint="Optional but helps at tax time" />
      <div className="fields">
        <label className="short">
          Amount
          <input name="amount" inputMode="decimal" placeholder="48.20" required />
        </label>
        <label>
          What for
          <select name="category" defaultValue="fuel">
            <option value="fuel">Fuel</option>
            <option value="materials">Materials (salt, mulch, parts)</option>
            <option value="other">Other</option>
          </select>
        </label>
      </div>
      <div className="fields">
        <label>
          For a client? <span className="hint">Optional</span>
          <select name="clientId" defaultValue="">
            <option value="">General, not one client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="short">
          Date
          <input type="date" name="spentOn" defaultValue={today} />
        </label>
      </div>
      <label>
        Note <span className="hint">Optional</span>
        <input name="note" />
      </label>
    </>
  );
}

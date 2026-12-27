import { centsToInput } from "@/lib/money";

// Description, quantity, price and taxable, shared by invoice and estimate line forms.
export default function LineFields({ l }: { l?: { description: string; quantity: number; unitCents: number; taxable: boolean } }) {
  return (
    <>
      <label>
        Description
        <input name="description" defaultValue={l?.description} required />
      </label>
      <div className="fields">
        <label className="short">
          Qty
          <input name="quantity" inputMode="numeric" defaultValue={l?.quantity ?? 1} />
        </label>
        <label className="short">
          Price
          <input
            name="price"
            inputMode="decimal"
            defaultValue={l && l.unitCents > 0 ? centsToInput(l.unitCents) : ""}
            required
          />
        </label>
        <label className="check" style={{ alignSelf: "flex-end", marginBottom: 16 }}>
          <input type="checkbox" name="taxable" defaultChecked={l?.taxable ?? true} /> Taxable
        </label>
      </div>
    </>
  );
}

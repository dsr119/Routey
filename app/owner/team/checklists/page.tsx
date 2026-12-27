import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { businesses, checklistChecks, checklistItems, crews } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { dayLabel, todayIn } from "@/lib/dates";
import { addChecklistItem, removeChecklistItem } from "@/app/actions/field";
import ActionForm from "@/components/ActionForm";

export default async function Checklists() {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const today = todayIn(biz?.timezone ?? "America/New_York");
  const crewList = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.businessId, owner.businessId), eq(crews.active, true)))
    .orderBy(asc(crews.name));
  const items = await db
    .select()
    .from(checklistItems)
    .where(
      and(
        eq(checklistItems.businessId, owner.businessId),
        eq(checklistItems.active, true),
        or(isNull(checklistItems.day), eq(checklistItems.day, today)),
      ),
    )
    .orderBy(asc(checklistItems.id));
  const later = await db
    .select()
    .from(checklistItems)
    .where(and(eq(checklistItems.businessId, owner.businessId), eq(checklistItems.active, true)))
    .then((all) => all.filter((i) => i.day && i.day > today));
  const checks = items.length
    ? await db
        .select()
        .from(checklistChecks)
        .where(and(eq(checklistChecks.day, today), inArray(checklistChecks.itemId, items.map((i) => i.id))))
    : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Crew lists for today</h1>
        </div>
      </div>
      <div className="split">
        <section>
          {crewList.length === 0 && <p className="muted">Add a crew first.</p>}
          {crewList.map((c) => {
            const mine = items.filter((i) => i.crewId === null || i.crewId === c.id);
            const done = mine.filter((i) => checks.some((k) => k.itemId === i.id && k.crewId === c.id)).length;
            return (
              <section key={c.id} className="ruled">
                <div className="row between">
                  <h2 style={{ margin: 0 }}>{c.name}</h2>
                  <span className="num">
                    {done} of {mine.length} done
                  </span>
                </div>
                {mine.length === 0 ? (
                  <p className="muted">Nothing on the list.</p>
                ) : (
                  <ul className="rail-list">
                    {mine.map((i) => {
                      const ticked = checks.some((k) => k.itemId === i.id && k.crewId === c.id);
                      return (
                        <li key={i.id} className="row between">
                          <span>
                            <span className={`state ${ticked ? "done" : "waiting"}`}>{ticked ? "Done" : "Not yet"}</span>{" "}
                            {i.text}
                            <span className="hint">
                              {" "}
                              {i.day ? "today only" : "every day"}
                              {i.crewId === null ? ", all crews" : ""}
                            </span>
                          </span>
                          <form action={removeChecklistItem} className="plain">
                            <input type="hidden" name="itemId" value={i.id} />
                            <button className="link danger" aria-label={`Remove ${i.text}`}>
                              Remove
                            </button>
                          </form>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
          {later.length > 0 && (
            <section className="ruled">
              <h2 className="label">Coming up</h2>
              <ul className="rail-list">
                {later.map((i) => (
                  <li key={i.id}>
                    {dayLabel(i.day!)}: {i.text}{" "}
                    <span className="hint">{crewList.find((c) => c.id === i.crewId)?.name ?? "all crews"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>
        <aside className="rail">
          <section className="ruled">
            <h2>Add to a list</h2>
            <ActionForm action={addChecklistItem} submit="Add">
              <label>
                What needs doing
                <input name="text" placeholder="Check plow hydraulics" required />
              </label>
              <label>
                Crew
                <select name="crewId" defaultValue="">
                  <option value="">Every crew</option>
                  {crewList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="plainset">
                <legend>When</legend>
                <label className="check">
                  <input type="radio" name="when" value="every" defaultChecked /> Every day
                </label>
                <label className="check">
                  <input type="radio" name="when" value="day" /> One day:
                  <input type="date" name="day" defaultValue={today} style={{ width: "auto", margin: "0 0 0 8px" }} />
                </label>
              </fieldset>
            </ActionForm>
          </section>
        </aside>
      </div>
    </>
  );
}

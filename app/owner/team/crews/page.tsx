import { and, asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db";
import { crewMembers, crews, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addCrew, addCrewMember, renameCrew, updateCrewMember } from "@/app/actions/crews";
import ActionForm from "@/components/ActionForm";

export default async function Crews() {
  const owner = await requireRole("owner");
  const crewList = await db
    .select()
    .from(crews)
    .where(eq(crews.businessId, owner.businessId))
    .orderBy(asc(crews.name));
  const employees = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.businessId, owner.businessId), eq(users.role, "employee"), eq(users.active, true)))
    .orderBy(asc(users.name));
  const members = crewList.length
    ? await db
        .select({
          crewId: crewMembers.crewId,
          userId: crewMembers.userId,
          isForeman: crewMembers.isForeman,
          name: users.name,
        })
        .from(crewMembers)
        .innerJoin(users, eq(crewMembers.userId, users.id))
        .where(inArray(crewMembers.crewId, crewList.map((c) => c.id)))
        .orderBy(asc(users.name))
    : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Crews</h1>
          <p className="muted" style={{ margin: "8px 0 0", maxWidth: "60ch" }}>
            A crew is one or more employees who work a route together. A crew can be one person.
          </p>
        </div>
      </div>
      {employees.length === 0 && (
        <p className="attention">
          Add employees on the <Link href="/owner/team">Team</Link> page first.
        </p>
      )}

      <div className="crew-grid">
        {crewList.map((crew) => {
          const list = members.filter((m) => m.crewId === crew.id);
          const free = employees.filter((e) => !list.some((m) => m.userId === e.id));
          return (
            <section key={crew.id} className="crew-card" aria-labelledby={`crew-${crew.id}`}>
              <h2 id={`crew-${crew.id}`}>{crew.name}</h2>
              {list.length === 0 && <p className="muted">Nobody on this crew yet.</p>}
              <ul className="members">
                {list.map((m) => (
                  <li key={m.userId}>
                    <span className="name">
                      {m.name} {m.isForeman && <span className="tag-foreman">Foreman</span>}
                    </span>
                    <form action={updateCrewMember} className="plain">
                      <input type="hidden" name="crewId" value={crew.id} />
                      <input type="hidden" name="userId" value={m.userId} />
                      <input type="hidden" name="change" value={m.isForeman ? "notForeman" : "foreman"} />
                      <button className="link">{m.isForeman ? "Not foreman" : "Make foreman"}</button>
                    </form>
                    <form action={updateCrewMember} className="plain">
                      <input type="hidden" name="crewId" value={crew.id} />
                      <input type="hidden" name="userId" value={m.userId} />
                      <input type="hidden" name="change" value="remove" />
                      <button className="link danger" aria-label={`Remove ${m.name} from ${crew.name}`}>
                        Remove
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
              {free.length > 0 && (
                <ActionForm action={addCrewMember} submit="Add to crew" secondary>
                  <input type="hidden" name="crewId" value={crew.id} />
                  <div className="row" style={{ alignItems: "flex-end" }}>
                    <label style={{ flex: "1 1 200px", margin: 0 }}>
                      Add someone
                      <select name="userId">
                        {free.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="check">
                      <input type="checkbox" name="isForeman" /> Foreman
                    </label>
                  </div>
                  <div style={{ height: 12 }} />
                </ActionForm>
              )}
              <details style={{ marginTop: 8 }}>
                <summary>Rename</summary>
                <ActionForm action={renameCrew} submit="Save" keep>
                  <input type="hidden" name="crewId" value={crew.id} />
                  <label>
                    Name
                    <input name="name" defaultValue={crew.name} required />
                  </label>
                </ActionForm>
              </details>
            </section>
          );
        })}

        <section className="crew-card" style={{ borderTopStyle: "dashed" }}>
          <h2>Add a crew</h2>
          <ActionForm action={addCrew} submit="Add crew">
            <label>
              Crew name
              <input name="name" placeholder="Crew 1" required />
            </label>
          </ActionForm>
        </section>
      </div>
    </>
  );
}

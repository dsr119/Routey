import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { setActive } from "@/app/actions/team";
import { AddEmployeeForm, ResetPinButton } from "@/components/TeamForms";

export default async function Team() {
  const owner = await requireRole("owner");
  const employees = await db
    .select()
    .from(users)
    .where(and(eq(users.businessId, owner.businessId), eq(users.role, "employee")))
    .orderBy(asc(users.name));

  return (
    <>
      <div className="page-head">
        <h1>Team</h1>
      </div>
      <div className="split">
        <section>
          {employees.length === 0 ? (
            <p className="muted">No employees yet. Add your first one.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Login ID</th>
                  <th>Phone</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.id} className={e.active ? "" : "inactive"}>
                    <td>
                      <b>{e.name}</b>
                      {!e.active && <span className="hint"> inactive</span>}
                    </td>
                    <td className="mono">{e.loginId}</td>
                    <td className="nowrap">{e.phone}</td>
                    <td className="right">
                      <div className="row tight" style={{ justifyContent: "flex-end", gap: "4px 16px" }}>
                        <ResetPinButton userId={e.id} />
                        <form action={setActive} className="plain">
                          <input type="hidden" name="userId" value={e.id} />
                          <input type="hidden" name="active" value={String(!e.active)} />
                          <button className={`link ${e.active ? "danger" : ""}`}>{e.active ? "Deactivate" : "Reactivate"}</button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <aside className="rail">
          <section className="ruled">
            <h2>Add an employee</h2>
            <p className="hint">They get a 7-digit ID and a 6-digit PIN to log in on their phone.</p>
            <AddEmployeeForm />
          </section>
        </aside>
      </div>
    </>
  );
}

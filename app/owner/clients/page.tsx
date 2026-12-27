import { Fragment } from "react";
import Link from "next/link";
import { and, arrayContains, asc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { clients, properties } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addClient } from "@/app/actions/clients";
import ActionForm from "@/components/ActionForm";
import { ClientFields } from "@/components/Fields";

export default async function Clients({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tag?: string }>;
}) {
  const owner = await requireRole("owner");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const tag = params.tag?.trim().toLowerCase() || null;

  // Drizzle leaves column names unqualified on a one-table select, so inside a
  // subquery on properties a bare "id" would mean properties.id. Name it in full.
  const outerClientId = sql.raw(`"clients"."id"`);
  const match = q
    ? or(
        ilike(clients.name, `%${q}%`),
        ilike(clients.phone, `%${q}%`),
        ilike(clients.email, `%${q}%`),
        sql`exists (select 1 from ${properties} where ${properties.clientId} = ${outerClientId} and ${properties.address} ilike ${`%${q}%`})`,
      )
    : undefined;

  const rows = await db
    .select({
      id: clients.id,
      name: clients.name,
      phone: clients.phone,
      active: clients.active,
      tags: clients.tags,
      address: sql<string | null>`(select ${properties.address} from ${properties} where ${properties.clientId} = ${outerClientId} order by ${properties.id} limit 1)`,
      propertyCount: sql<number>`(select count(*)::int from ${properties} where ${properties.clientId} = ${outerClientId})`,
    })
    .from(clients)
    .where(and(eq(clients.businessId, owner.businessId), match, tag ? arrayContains(clients.tags, [tag]) : undefined))
    .orderBy(asc(clients.name));

  const allTags = await db
    .selectDistinct({ tag: sql<string>`unnest(${clients.tags})` })
    .from(clients)
    .where(eq(clients.businessId, owner.businessId))
    .orderBy(sql`1`);

  // Group by first letter, like a phone book, so a long list is easy to scan.
  const letter = (name: string) => (/[a-z]/i.test(name[0] ?? "") ? name[0].toUpperCase() : "#");
  const active = rows.filter((c) => c.active).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Clients</h1>
        </div>
        <span className="muted num">
          {active} active{rows.length > active ? `, ${rows.length - active} inactive` : ""}
        </span>
      </div>

      <div className="split">
        <section>
          <form role="search" className="row tight" style={{ marginBottom: 8 }}>
            <label className="sr-only" htmlFor="q">
              Search clients
            </label>
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Name, phone, email or address"
              style={{ flex: 1, margin: 0 }}
            />
            <button className="secondary">Search</button>
          </form>
          {allTags.length > 0 && (
            <nav className="tags tag-filter" aria-label="Filter by tag">
              {allTags.map(({ tag: t }) => (
                <Link
                  key={t}
                  className="tag"
                  href={t === tag ? "/owner/clients" : `/owner/clients?tag=${encodeURIComponent(t)}`}
                  aria-current={t === tag ? "true" : undefined}
                >
                  {t}
                </Link>
              ))}
            </nav>
          )}
          {(q || tag) && (
            <p className="hint">
              {q ? <>Showing matches for &ldquo;{q}&rdquo;</> : <>Showing clients tagged {tag}</>}.{" "}
              <Link href="/owner/clients">Show all</Link>
              {tag && rows.length > 0 && (
                <>
                  {" "}or <Link href={`/owner/clients/email?tag=${encodeURIComponent(tag)}`}>email these {rows.length}</Link>
                </>
              )}
            </p>
          )}

          {rows.length === 0 ? (
            <p className="muted">{q || tag ? "No clients match that." : "No clients yet. Add your first one."}</p>
          ) : (
            <table className="cards">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Address</th>
                  <th>Phone</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c, i) => (
                  <Fragment key={c.id}>
                    {!q && !tag && rows.length > 15 && (i === 0 || letter(rows[i - 1].name) !== letter(c.name)) && (
                      <tr className="group-row" aria-hidden="true">
                        <td colSpan={3}>{letter(c.name)}</td>
                      </tr>
                    )}
                    <tr className={c.active ? "" : "inactive"}>
                      <td data-label="Name" className="wide">
                        <Link href={`/owner/clients/${c.id}`}>
                          <b>{c.name}</b>
                        </Link>
                        {!c.active && <span className="hint"> inactive</span>}
                        {c.tags.length > 0 && (
                          <span className="tags" style={{ marginLeft: 8 }}>
                            {c.tags.map((t) => (
                              <span key={t} className="tag">
                                {t}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td data-label="Address" className="wide">
                        {c.address ?? <span className="muted">No property yet</span>}
                        {c.propertyCount > 1 && <span className="muted"> +{c.propertyCount - 1} more</span>}
                      </td>
                      <td data-label="Phone" className="nowrap">{c.phone}</td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <aside className="rail">
          <section className="ruled">
            <h2>Add a client</h2>
            <ActionForm action={addClient} submit="Add client">
              <ClientFields />
            </ActionForm>
          </section>
        </aside>
      </div>
    </>
  );
}

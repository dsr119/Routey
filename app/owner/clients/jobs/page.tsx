import Link from "next/link";
import { and, arrayContains, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { clients, crews, jobs, properties } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { hasMapsKey } from "@/lib/geocode";
import { formatCents } from "@/lib/money";
import { scheduleLabel, WEEKDAYS } from "@/lib/schedule-rules";
import { FREQUENCY_LABELS } from "@/components/Fields";

type Params = { view?: string; tag?: string; how?: string; crew?: string; sort?: string };

const VIEWS = [
  { key: "list", label: "List" },
  { key: "week", label: "Week" },
  { key: "map", label: "Map" },
];

export default async function AllJobs({ searchParams }: { searchParams: Promise<Params> }) {
  const owner = await requireRole("owner");
  const p = await searchParams;
  const view = VIEWS.find((v) => v.key === p.view)?.key ?? "list";
  const tag = p.tag?.toLowerCase() || null;
  const how = p.how && p.how in FREQUENCY_LABELS ? p.how : null;
  const crewId = p.crew ? Number(p.crew) : null;
  const sort = p.sort === "price" || p.sort === "service" ? p.sort : "client";

  const crewList = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.businessId, owner.businessId), eq(crews.active, true)))
    .orderBy(asc(crews.name));
  const rows = await db
    .select({
      job: jobs,
      client: clients.name,
      clientId: clients.id,
      clientTags: clients.tags,
      address: properties.address,
      propertyId: properties.id,
      hasPin: sql<boolean>`${properties.lat} is not null`,
    })
    .from(jobs)
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(
      and(
        eq(jobs.businessId, owner.businessId),
        eq(jobs.active, true),
        how ? eq(jobs.frequency, how as "weekly") : undefined,
        crewId ? eq(jobs.crewId, crewId) : undefined,
        tag ? sql`(${arrayContains(jobs.tags, [tag])} or ${arrayContains(clients.tags, [tag])})` : undefined,
      ),
    )
    .orderBy(asc(clients.name), asc(jobs.id));
  if (sort === "price") rows.sort((a, b) => b.job.priceCents - a.job.priceCents);
  if (sort === "service") rows.sort((a, b) => a.job.service.localeCompare(b.job.service));

  const allTags = [...new Set(rows.flatMap((r) => [...r.job.tags, ...r.clientTags]))].sort();
  const link = (change: Partial<Params>) => {
    const next = { view, tag: tag ?? undefined, how: how ?? undefined, crew: p.crew, sort, ...change };
    const qs = Object.entries(next)
      .filter(([k, v]) => v && !(k === "view" && v === "list") && !(k === "sort" && v === "client"))
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return `/owner/clients/jobs${qs ? `?${qs}` : ""}`;
  };
  const crewName = (id: number | null) => crewList.find((c) => c.id === id)?.name;
  const weekly = rows.filter((r) => (r.job.frequency === "weekly" || r.job.frequency === "biweekly") && r.job.weekday !== null);
  const unscheduled = rows.filter((r) => (r.job.frequency === "weekly" || r.job.frequency === "biweekly") && r.job.weekday === null);
  const total = rows.reduce((s, r) => s + r.job.priceCents, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>All jobs</h1>
          <span className="muted num">
            {rows.length} active job{rows.length === 1 ? "" : "s"}, {formatCents(total)} a visit in all
          </span>
        </div>
        <a className="button secondary" href="/owner/export/jobs.csv" download>
          Download CSV
        </a>
      </div>

      <div className="filters">
        <nav className="seg" aria-label="View">
          {VIEWS.map((v) => (
            <Link key={v.key} href={link({ view: v.key })} aria-current={v.key === view ? "page" : undefined}>
              {v.label}
            </Link>
          ))}
        </nav>
        <form className="row tight" action="/owner/clients/jobs">
          {view !== "list" && <input type="hidden" name="view" value={view} />}
          {tag && <input type="hidden" name="tag" value={tag} />}
          <label>
            How often
            <select name="how" defaultValue={how ?? ""}>
              <option value="">Any</option>
              {Object.entries(FREQUENCY_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Crew
            <select name="crew" defaultValue={p.crew ?? ""}>
              <option value="">Any</option>
              {crewList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {view === "list" && (
            <label>
              Sort by
              <select name="sort" defaultValue={sort}>
                <option value="client">Client</option>
                <option value="service">Service</option>
                <option value="price">Price, high to low</option>
              </select>
            </label>
          )}
          <button className="secondary">Show</button>
        </form>
      </div>
      {(allTags.length > 0 || tag) && (
        <nav className="tags tag-filter" aria-label="Filter by tag">
          {(tag && !allTags.includes(tag) ? [tag, ...allTags] : allTags).map((t) => (
            <Link key={t} className="tag" href={link({ tag: t === tag ? undefined : t })} aria-current={t === tag ? "true" : undefined}>
              {t}
            </Link>
          ))}
        </nav>
      )}

      {rows.length === 0 ? (
        <p className="ruled muted">No jobs match.</p>
      ) : view === "week" ? (
        <>
          <div className="week-board">
            {[1, 2, 3, 4, 5, 6, 0].map((i) => {
              const d = WEEKDAYS[i];
              const today = weekly.filter((r) => r.job.weekday === i);
              return (
                <section key={d} aria-label={d}>
                  <h2 className="label">
                    {d} <span className="count">{today.length}</span>
                  </h2>
                  <ul>
                    {today.map((r) => (
                      <li key={r.job.id}>
                        <Link href={`/owner/clients/${r.clientId}`}>{r.client}</Link>
                        <span className="hint">
                          {r.job.service}
                          {r.job.frequency === "biweekly" && ", every other week"}
                          {r.job.crewId ? `, ${crewName(r.job.crewId)}` : ", no crew"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
          {unscheduled.length > 0 && (
            <p className="attention">
              {unscheduled.length} repeating job{unscheduled.length === 1 ? " has" : "s have"} no day set, so{" "}
              {unscheduled.length === 1 ? "it" : "they"} won&apos;t go on routes by themselves:{" "}
              {unscheduled.map((r, i) => (
                <span key={r.job.id}>
                  {i > 0 && ", "}
                  <Link href={`/owner/clients/${r.clientId}`}>{r.client}</Link>
                </span>
              ))}
              .
            </p>
          )}
        </>
      ) : view === "map" ? (
        hasMapsKey() ? (
          <figure className="map-figure">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/owner/clients/jobs/map?ids=${[...new Set(rows.filter((r) => r.hasPin).map((r) => r.propertyId))].join(",")}`}
              alt={`Map of ${rows.filter((r) => r.hasPin).length} job locations`}
            />
            {rows.some((r) => !r.hasPin) && (
              <figcaption className="hint">
                {rows.filter((r) => !r.hasPin).length} address{rows.filter((r) => !r.hasPin).length === 1 ? "" : "es"} couldn&apos;t
                be found on the map.
              </figcaption>
            )}
          </figure>
        ) : (
          <p className="ruled muted">The map needs the Google Maps key. Until then, use the list or week view.</p>
        )
      ) : (
        <table className="cards">
          <thead>
            <tr>
              <th>Client</th>
              <th>Service</th>
              <th>Schedule</th>
              <th className="money">Price</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.job.id}>
                <td data-label="Client" className="wide">
                  <Link href={`/owner/clients/${r.clientId}`}>
                    <b>{r.client}</b>
                  </Link>
                  <div className="hint">{r.address}</div>
                </td>
                <td data-label="Service">
                  {r.job.service}
                  {r.job.urgent && <span className="urgent"> Urgent</span>}
                  {r.job.tags.length > 0 && (
                    <div className="tags">
                      {r.job.tags.map((t) => (
                        <span key={t} className="tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td data-label="Schedule">
                  {r.job.crewId || r.job.startsOn
                    ? scheduleLabel({ ...r.job, crewName: crewName(r.job.crewId) })
                    : FREQUENCY_LABELS[r.job.frequency]}
                </td>
                <td data-label="Price" className="money">
                  {formatCents(r.job.priceCents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

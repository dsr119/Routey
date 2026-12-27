import Link from "next/link";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { businesses, crews, routes, stops } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addDays, dayLabel, isDay, todayIn } from "@/lib/dates";
import { createRoute, fillRoutesForDay, stormRunAction } from "@/app/actions/routes";
import ActionForm from "@/components/ActionForm";
import RouteLine from "@/components/RouteLine";

export default async function Routes({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>;
}) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const asked = (await searchParams).day;
  const day = isDay(asked) ? asked : todayIn(biz?.timezone ?? "America/New_York");

  const list = await db
    .select({
      id: routes.id,
      crew: crews.name,
      total: sql<number>`(select count(*)::int from ${stops} where ${stops.routeId} = ${routes.id})`,
      done: sql<number>`(select count(*)::int from ${stops} where ${stops.routeId} = ${routes.id} and ${stops.status} in ('done', 'not_done'))`,
      statuses: sql<string[]>`(select coalesce(array_agg(${stops.status}::text order by ${stops.position}), '{}') from ${stops} where ${stops.routeId} = ${routes.id})`,
    })
    .from(routes)
    .innerJoin(crews, eq(routes.crewId, crews.id))
    .where(and(eq(routes.businessId, owner.businessId), eq(routes.day, day)))
    .orderBy(asc(crews.name));

  const crewList = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.businessId, owner.businessId), eq(crews.active, true)))
    .orderBy(asc(crews.name));

  const today = todayIn(biz?.timezone ?? "America/New_York");

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Routes{day === today ? ", today" : ""}</span>
          <h1>{dayLabel(day)}</h1>
        </div>
        <nav className="dayswitch" aria-label="Pick a day">
          <Link className="button secondary" href={`/owner/routes?day=${addDays(day, -1)}`} aria-label="Day before">
            ←
          </Link>
          <form>
            <label className="sr-only" htmlFor="day">
              Day
            </label>
            <input id="day" type="date" name="day" defaultValue={day} />
            <button className="secondary">Go</button>
          </form>
          <Link className="button secondary" href={`/owner/routes?day=${addDays(day, 1)}`} aria-label="Next day">
            →
          </Link>
          {day !== today && (
            <Link className="button secondary" href="/owner/routes">
              Today
            </Link>
          )}
        </nav>
      </div>

      {list.length === 0 ? (
        <p className="ruled muted">No routes on this day.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Crew</th>
              <th style={{ width: "50%" }}>Progress</th>
              <th className="num">Done</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/owner/routes/${r.id}`}>
                    <b>{r.crew}</b>
                  </Link>
                </td>
                <td>
                  {r.total === 0 ? (
                    <span className="muted">No stops yet</span>
                  ) : (
                    <RouteLine compact label={`${r.crew} progress`} stops={r.statuses.map((status) => ({ status }))} />
                  )}
                </td>
                <td className="num">
                  {r.done} of {r.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {crewList.length === 0 ? (
        <p className="attention ruled">
          Add a crew on the <Link href="/owner/team/crews">Crews</Link> page first.
        </p>
      ) : (
        <div className="route-tools">
          <section className="ruled">
            <h2>Scheduled jobs</h2>
            <p className="hint">
              Puts this day&apos;s weekly, every-two-weeks and dated jobs on their crews&apos; routes. Routey also does
              this each night for the next day.
            </p>
            <ActionForm action={fillRoutesForDay} submit="Fill routes" keep>
              <input type="hidden" name="day" value={day} />
            </ActionForm>
          </section>

          <section className="ruled storm">
            <h2>Storm run</h2>
            <p className="hint">Every plow client on a route at once. Each job goes to its own crew.</p>
            <ActionForm action={stormRunAction} submit="Start storm run" keep buttonClass="big">
              <input type="hidden" name="day" value={day} />
              <label>
                Crew for plow jobs with no crew
                <select name="crewId" defaultValue="">
                  <option value="">Leave them off</option>
                  {crewList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </ActionForm>
          </section>

          <section className="ruled">
            <h2>New route</h2>
            <ActionForm action={createRoute} submit="Create route">
              <input type="hidden" name="day" value={day} />
              <label>
                Crew
                <select name="crewId">
                  {crewList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </ActionForm>
          </section>
        </div>
      )}
    </>
  );
}

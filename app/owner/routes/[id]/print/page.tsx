import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, crews, jobs, properties, routes, stops } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { dayLabel } from "@/lib/dates";
import PrintButton from "@/components/PrintButton";

// A route sheet for the truck: print it or save it as a PDF.
export default async function PrintRoute({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireRole("owner");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const route = await db.query.routes.findFirst({ where: and(eq(routes.id, id), eq(routes.businessId, owner.businessId)) });
  if (!route) notFound();
  const crew = await db.query.crews.findFirst({ where: eq(crews.id, route.crewId) });
  const list = await db
    .select({
      id: stops.id,
      client: clients.name,
      phone: clients.phone,
      address: properties.address,
      description: properties.description,
      service: jobs.service,
      urgent: jobs.urgent,
      estimate: jobs.estimatedMinutes,
    })
    .from(stops)
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(eq(stops.routeId, route.id))
    .orderBy(asc(stops.position));
  const total = list.reduce((t, s) => t + (s.estimate ?? 0), 0);

  return (
    <div className="route-sheet">
      <div className="row between no-print" style={{ marginBottom: 16 }}>
        <Link className="back" href={`/owner/routes/${route.id}`}>
          ← Back to the route
        </Link>
        <PrintButton />
      </div>
      <div className="page-head">
        <div>
          <span className="eyebrow">{dayLabel(route.day)}</span>
          <h1>{crew?.name} route sheet</h1>
        </div>
        <span className="num">
          {list.length} stops &middot; about {Math.round(total / 6) / 10} hours on site
        </span>
      </div>
      <p>
        <b>Start:</b> {route.startAddress ?? "not set"} &nbsp; <b>End:</b> {route.endAddress ?? "not set"}
      </p>
      <table>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Stop</th>
            <th className="num">Est.</th>
            <th>Arrived</th>
            <th>Done</th>
          </tr>
        </thead>
        <tbody>
          {list.map((s, i) => (
            <tr key={s.id}>
              <td className="num display" style={{ fontSize: "var(--fs-2)", fontWeight: 700 }}>
                {i + 1}
              </td>
              <td>
                <b>{s.client}</b>
                {s.urgent && <span className="urgent"> Urgent</span>}
                {s.phone && <span className="hint"> {s.phone}</span>}
                <div>{s.address}</div>
                <div className="hint">{s.service}</div>
                {s.description && <div style={{ whiteSpace: "pre-wrap" }}>{s.description}</div>}
              </td>
              <td className="num">{s.estimate ? `${s.estimate}m` : ""}</td>
              <td className="write-in" />
              <td className="write-in" />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

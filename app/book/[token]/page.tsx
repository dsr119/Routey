import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, properties, timeSlots } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { book, openSlots } from "@/lib/booking";
import { todayIn } from "@/lib/dates";

export const dynamic = "force-dynamic";

// Public page where people pick an open time for an estimate visit.
async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{12,}$/.test(token)) return null;
  return db.query.businesses.findFirst({ where: eq(businesses.bookingToken, token) });
}

export default async function Book({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string; booked?: string }>;
}) {
  const { token } = await params;
  const { error, booked } = await searchParams;
  const biz = await load(token);
  if (!biz) notFound();
  const tz = biz.timezone;
  const user = await getCurrentUser();
  const me = user?.role === "client" && user.businessId === biz.id && user.clientId
    ? await db.query.clients.findFirst({ where: eq(clients.id, user.clientId) })
    : null;
  const myProp = me ? await db.query.properties.findFirst({ where: eq(properties.clientId, me.id) }) : null;
  const slots = await openSlots(biz.id);
  const bookedSlot =
    booked && Number.isInteger(Number(booked))
      ? await db.query.timeSlots.findFirst({ where: and(eq(timeSlots.id, Number(booked)), eq(timeSlots.businessId, biz.id)) })
      : null;
  const byDay = new Map<string, typeof slots>();
  for (const s of slots) {
    const d = todayIn(tz, s.startsAt);
    byDay.set(d, [...(byDay.get(d) ?? []), s]);
  }
  const time = (at: Date) => at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  const dayName = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

  async function submit(form: FormData) {
    "use server";
    const b = await load(token);
    if (!b) redirect("/");
    // Bots fill every field; people never see this one.
    if (String(form.get("website") ?? "")) redirect(`/book/${token}?booked=1`);
    const name = String(form.get("name") ?? "").trim().slice(0, 120);
    const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200) || null;
    const phone = String(form.get("phone") ?? "").trim().slice(0, 40) || null;
    const address = String(form.get("address") ?? "").trim().slice(0, 300);
    const note = String(form.get("note") ?? "").trim().slice(0, 1000) || null;
    const slotId = Number(form.get("slotId"));
    const back = (msg: string) => redirect(`/book/${token}?error=${encodeURIComponent(msg)}`);
    if (!Number.isInteger(slotId) || slotId <= 0) back("Pick a time.");
    if (!name) back("Enter your name.");
    if (!address) back("Enter the address for the visit.");
    if (!email && !phone) back("Enter an email or phone so we can reach you.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("Check the email address.");
    const u = await getCurrentUser();
    const clientId = u?.role === "client" && u.businessId === b.id ? u.clientId : null;
    const r = await book(b.id, { slotId, name, email, phone, address, note, clientId });
    if (!r.ok) back(r.error ?? "That didn't work. Try again.");
    redirect(`/book/${token}?booked=${slotId}`);
  }

  return (
    <main className="reading">
      <div className="pay-head">
        {biz.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={biz.logoUrl} alt="" />
        )}
        <span className="display" style={{ fontSize: "var(--fs-2)", fontWeight: 700 }}>
          {biz.name}
        </span>
      </div>

      {booked ? (
        <section className="amount-due">
          <h1>You&apos;re booked</h1>
          {bookedSlot && (
            <p className="figure" style={{ fontSize: "var(--fs-4)" }}>
              {dayName(todayIn(tz, bookedSlot.startsAt))}, {time(bookedSlot.startsAt)}
            </p>
          )}
          <p>We&apos;ll come look at the work and send you an estimate. If something changes, call us{biz.phone ? ` at ${biz.phone}` : ""}.</p>
        </section>
      ) : (
        <>
          <section className="amount-due">
            <h1>Book a free estimate visit</h1>
            {biz.bookingNote && <p>{biz.bookingNote}</p>}
          </section>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {slots.length === 0 ? (
            <p className="muted">
              No open times right now.{biz.phone && <> Call <a href={`tel:${biz.phone.replace(/[^0-9+]/g, "")}`}>{biz.phone}</a> and we&apos;ll find one.</>}
            </p>
          ) : (
            <form action={submit} className="book-form">
              <fieldset className="plainset">
                <legend>Pick a time</legend>
                {[...byDay.entries()].map(([d, list]) => (
                  <div key={d} className="book-day">
                    <h2 className="label">{dayName(d)}</h2>
                    <div className="slot-choices">
                      {list.map((s) => (
                        <label key={s.id} className="slot-choice">
                          <input type="radio" name="slotId" value={s.id} required />
                          <span>{time(s.startsAt)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </fieldset>
              <label>
                Your name
                <input name="name" autoComplete="name" defaultValue={me?.name ?? ""} required />
              </label>
              <label>
                Address for the visit
                <input name="address" autoComplete="street-address" defaultValue={myProp?.address ?? ""} required />
              </label>
              <div className="fields">
                <label>
                  Email
                  <input name="email" type="email" autoComplete="email" defaultValue={me?.email ?? ""} />
                </label>
                <label>
                  Phone
                  <input name="phone" type="tel" autoComplete="tel" defaultValue={me?.phone ?? ""} />
                </label>
              </div>
              <label>
                What do you need done? <span className="hint">Optional</span>
                <textarea name="note" rows={3} />
              </label>
              <div className="hp" aria-hidden="true">
                <label>
                  Website
                  <input name="website" tabIndex={-1} autoComplete="off" />
                </label>
              </div>
              <button className="big">Book this time</button>
            </form>
          )}
        </>
      )}
    </main>
  );
}

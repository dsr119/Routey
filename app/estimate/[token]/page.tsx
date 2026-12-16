import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { estimates, invoices, photos, properties } from "@/db/schema";
import { acceptEstimate, declineEstimate, estimateWithLines } from "@/lib/estimates";
import { formatCents } from "@/lib/money";
import InvoiceView from "@/components/InvoiceView";

export const dynamic = "force-dynamic";

// Public page behind the emailed estimate link. The token is the only key.
async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const est = await db.query.estimates.findFirst({ where: eq(estimates.publicToken, token) });
  if (!est || est.status === "draft") return null;
  return estimateWithLines(est.id);
}

export default async function PublicEstimate({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const data = await load(token);
  if (!data) notFound();
  const { estimate, lines, client, business } = data;
  const pics = await db
    .select({ id: photos.id })
    .from(photos)
    .where(and(eq(photos.estimateId, estimate.id), eq(photos.businessId, business.id)))
    .orderBy(asc(photos.id));
  const prop = estimate.propertyId
    ? await db.query.properties.findFirst({ where: eq(properties.id, estimate.propertyId) })
    : null;
  const deposit = estimate.depositInvoiceId
    ? await db.query.invoices.findFirst({ where: eq(invoices.id, estimate.depositInvoiceId) })
    : null;

  async function accept() {
    "use server";
    const result = await acceptEstimate(token);
    if (result.payToken) redirect(`/pay/${result.payToken}`);
    if (result.error) redirect(`/estimate/${token}?error=${encodeURIComponent(result.error)}`);
    redirect(`/estimate/${token}`);
  }
  async function decline() {
    "use server";
    await declineEstimate(token);
    redirect(`/estimate/${token}`);
  }

  return (
    <main className="reading">
      <div className="pay-head">
        {business.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={business.logoUrl} alt="" />
        )}
        <span className="display" style={{ fontSize: "var(--fs-2)", fontWeight: 700 }}>
          {business.name}
        </span>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="amount-due" aria-live="polite">
        <h1 className="label">Estimate {estimate.number}</h1>
        <p className="figure">{formatCents(estimate.totalCents)}</p>
        {estimate.status === "sent" ? (
          <>
            <p>
              {estimate.depositCents > 0
                ? `If it looks right, accept it and pay the ${formatCents(estimate.depositCents)} deposit to get on the schedule.`
                : "If it looks right, accept it and we'll get you on the schedule."}
            </p>
            <div className="pay-choices">
              <form action={accept}>
                <button className="big" style={{ width: "100%" }}>
                  {estimate.depositCents > 0 ? `Accept and pay ${formatCents(estimate.depositCents)} deposit` : "Accept estimate"}
                </button>
              </form>
              <form action={decline}>
                <button className="link">No thanks</button>
              </form>
            </div>
          </>
        ) : estimate.status === "declined" ? (
          <p>You turned this estimate down. If you change your mind, give us a call.</p>
        ) : (
          <>
            <p className="notice">Accepted. Thank you! We&apos;ll be in touch to schedule the work.</p>
            {deposit && deposit.status === "sent" && deposit.payToken && (
              <p>
                <a className="button" href={`/pay/${deposit.payToken}`}>
                  Pay the {formatCents(deposit.totalCents)} deposit
                </a>
              </p>
            )}
          </>
        )}
      </section>

      <InvoiceView
        invoice={{ ...estimate, status: "estimate", paidAt: null, dueAt: null }}
        lines={lines}
        business={business}
        client={client}
        serviceAddress={prop?.address ?? null}
        serviceDate={null}
        docTitle="Estimate"
        toLabel="Prepared for"
        statusText={estimate.status === "sent" ? "Waiting on you" : estimate.status === "declined" ? "Declined" : "Accepted"}
        statusClass={estimate.status === "sent" ? "opened" : estimate.status === "declined" ? "overdue" : "paid"}
        note={estimate.note}
        depositCents={estimate.depositCents}
        photoIds={pics.map((p) => p.id)}
        photoSuffix={`?e=${token}`}
      />
      {business.phone && (
        <p className="muted" style={{ marginTop: 24 }}>
          Questions? Call <a href={`tel:${business.phone.replace(/[^0-9+]/g, "")}`}>{business.phone}</a>.
        </p>
      )}
    </main>
  );
}

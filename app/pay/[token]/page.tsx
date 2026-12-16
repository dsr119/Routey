import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, invoiceLines, invoices } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { recordInvoiceView, startCheckout } from "@/lib/invoicing";
import { convenienceFee } from "@/lib/billing";
import { formatCents } from "@/lib/money";
import InvoiceView from "@/components/InvoiceView";

export const dynamic = "force-dynamic";

// Public page behind the emailed pay link. The token is the only key, so it
// shows this one invoice and nothing else.
async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const invoice = await db.query.invoices.findFirst({ where: eq(invoices.payToken, token) });
  if (!invoice || invoice.status === "draft") return null;
  const lines = await db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoice.id))
    .orderBy(asc(invoiceLines.id));
  const client = await db.query.clients.findFirst({ where: eq(clients.id, invoice.clientId) });
  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, invoice.businessId) });
  return business ? { invoice, lines, client, business } : null;
}

// Link previews in texting and email apps, and email link scanners, fetch the
// page before anyone taps it. They name themselves in the user agent, so skip them.
const PREVIEW_BOTS = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|discord|scan|safelinks|curl|wget/i;

async function countView(invoiceId: number, businessId: number) {
  const agent = (await headers()).get("user-agent") ?? "";
  if (!agent || PREVIEW_BOTS.test(agent)) return;
  const user = await getCurrentUser();
  if (user && user.businessId === businessId && user.role !== "client") return;
  try {
    await recordInvoiceView(invoiceId);
  } catch (e) {
    // Never keep a client from paying because the view count failed.
    console.error("Couldn't record invoice view", e);
  }
}

export default async function PayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ paid?: string; error?: string }>;
}) {
  const { token } = await params;
  const { paid, error } = await searchParams;
  const data = await load(token);
  if (!data) notFound();
  const { invoice, business } = data;
  if (invoice.status === "sent") await countView(invoice.id, business.id);

  async function pay(form: FormData) {
    "use server";
    const result = await startCheckout(token, form.get("method") === "bank" ? "bank" : "card");
    if (result.url) redirect(result.url);
    redirect(`/pay/${token}?error=${encodeURIComponent(result.error ?? "Something went wrong.")}`);
  }

  const fee = convenienceFee(invoice.totalCents, business.convenienceFeeMilli);
  const due = invoice.dueAt
    ? invoice.dueAt.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: business.timezone })
    : null;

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
        {invoice.status === "paid" ? (
          <>
            <h1 className="label">Invoice {invoice.number}</h1>
            <p className="figure paid-stamp">Paid</p>
            <p>Thank you. Nothing more is owed on this invoice.</p>
          </>
        ) : invoice.status === "void" ? (
          <>
            <h1 className="label">Invoice {invoice.number}</h1>
            <p className="figure muted">Canceled</p>
            <p>This invoice was canceled. Nothing is owed.</p>
          </>
        ) : paid ? (
          <>
            <h1 className="label">Invoice {invoice.number}</h1>
            <p className="figure">{formatCents(invoice.totalCents)}</p>
            <p className="notice">Thank you! Your payment is going through. This page will show Paid shortly.</p>
          </>
        ) : (
          <>
            <h1 className="label">Amount due, invoice {invoice.number}</h1>
            <p className="figure">{formatCents(invoice.totalCents)}</p>
            {due && <p>{invoice.dueAt && invoice.dueAt < new Date() ? `Was due ${due}.` : `Due by ${due}.`}</p>}
            <form action={pay} className="pay-choices">
              <button className="big" name="method" value="card">
                Pay by card{fee > 0 ? `, ${formatCents(invoice.totalCents + fee)}` : ""}
              </button>
              {business.allowBankPayments && (
                <button className="big secondary" name="method" value="bank">
                  Pay from bank account, {formatCents(invoice.totalCents)}
                </button>
              )}
            </form>
            <p className="hint" style={{ marginTop: 8 }}>
              {fee > 0 && `Card payments include a ${formatCents(fee)} processing fee. `}
              {business.allowBankPayments && fee > 0 && "Bank payments have no fee. "}
              You&apos;ll finish on Stripe&apos;s secure page.
            </p>
          </>
        )}
      </section>

      <InvoiceView {...data} serviceAddress={null} serviceDate={null} note={invoice.note} />
      {business.phone && (
        <p className="muted" style={{ marginTop: 24 }}>
          Questions? Call <a href={`tel:${business.phone.replace(/[^0-9+]/g, "")}`}>{business.phone}</a>.
        </p>
      )}
    </main>
  );
}

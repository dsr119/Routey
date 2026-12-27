import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, invoiceLines, invoices, payments, syncLog } from "@/db/schema";
import { appUrl } from "./stripe";

// QuickBooks Online, one way: Routey sends clients, invoices and payments to
// QuickBooks so the books stay current. Needs an Intuit developer app:
// QBO_CLIENT_ID, QBO_CLIENT_SECRET, and QBO_ENVIRONMENT (sandbox or
// production). The redirect URI to register is <APP_URL>/api/quickbooks/callback.

const SCOPE = "com.intuit.quickbooks.accounting";
const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";

export function qboConfigured(): boolean {
  return !!process.env.QBO_CLIENT_ID && !!process.env.QBO_CLIENT_SECRET;
}

function apiBase(): string {
  // QBO_API_URL only exists so tests can point at a fake server.
  if (process.env.QBO_API_URL) return process.env.QBO_API_URL.replace(/\/$/, "");
  return process.env.QBO_ENVIRONMENT === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";
}

export function redirectUri(): string {
  return `${appUrl()}/api/quickbooks/callback`;
}

export function authorizeUrl(state: string): string {
  const u = new URL("https://appcenter.intuit.com/connect/oauth2");
  u.searchParams.set("client_id", process.env.QBO_CLIENT_ID ?? "");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPE);
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("state", state);
  return u.toString();
}

async function tokenRequest(body: Record<string, string>) {
  const basic = Buffer.from(`${process.env.QBO_CLIENT_ID}:${process.env.QBO_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(process.env.QBO_TOKEN_URL ?? TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`QuickBooks sign-in failed (${res.status})`);
  return (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
}

export async function connect(businessId: number, code: string, realmId: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  await db
    .update(businesses)
    .set({
      qboRealmId: realmId,
      qboAccessToken: t.access_token,
      qboRefreshToken: t.refresh_token,
      qboTokenExpiresAt: new Date(Date.now() + (t.expires_in - 60) * 1000),
      qboItemId: null,
    })
    .where(eq(businesses.id, businessId));
  await log(businessId, "quickbooks", true, "Connected to QuickBooks.");
}

export async function disconnect(businessId: number) {
  await db
    .update(businesses)
    .set({ qboRealmId: null, qboAccessToken: null, qboRefreshToken: null, qboTokenExpiresAt: null, qboItemId: null })
    .where(eq(businesses.id, businessId));
}

async function log(businessId: number, kind: string, ok: boolean, message: string) {
  await db.insert(syncLog).values({ businessId, kind, ok, message: message.slice(0, 500) });
}

// A signed-in API caller for one business, refreshing the token when needed.
async function client(businessId: number) {
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  if (!qboConfigured() || !biz?.qboRealmId || !biz.qboRefreshToken) return null;
  let token = biz.qboAccessToken;
  if (!token || !biz.qboTokenExpiresAt || biz.qboTokenExpiresAt < new Date()) {
    const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: biz.qboRefreshToken });
    token = t.access_token;
    await db
      .update(businesses)
      .set({
        qboAccessToken: t.access_token,
        qboRefreshToken: t.refresh_token,
        qboTokenExpiresAt: new Date(Date.now() + (t.expires_in - 60) * 1000),
      })
      .where(eq(businesses.id, businessId));
  }
  const base = `${apiBase()}/v3/company/${biz.qboRealmId}`;
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(`${base}/${path}${sep}minorversion=75`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = json?.Fault?.Error?.[0];
      throw new Error(detail ? `${detail.Message}: ${detail.Detail ?? ""}` : `QuickBooks error ${res.status}`);
    }
    return json as T;
  }
  const query = <T>(q: string) => call<{ QueryResponse: Record<string, T[] | undefined> }>(`query?query=${encodeURIComponent(q)}`);
  return { biz, call, query };
}

type Api = NonNullable<Awaited<ReturnType<typeof client>>>;
const quote = (s: string) => s.replace(/'/g, "\\'");

// The one QuickBooks item every Routey line is booked to.
async function serviceItem(api: Api): Promise<string> {
  if (api.biz.qboItemId) return api.biz.qboItemId;
  const found = await api.query<{ Id: string }>("select Id from Item where Name = 'Routey services'");
  let id = found.QueryResponse.Item?.[0]?.Id;
  if (!id) {
    const acct = await api.query<{ Id: string }>("select Id from Account where AccountType = 'Income' maxresults 1");
    const income = acct.QueryResponse.Account?.[0]?.Id;
    if (!income) throw new Error("QuickBooks has no income account to book services to.");
    const made = await api.call<{ Item: { Id: string } }>("item", {
      Name: "Routey services",
      Type: "Service",
      IncomeAccountRef: { value: income },
    });
    id = made.Item.Id;
  }
  await db.update(businesses).set({ qboItemId: id }).where(eq(businesses.id, api.biz.id));
  return id;
}

async function customerFor(api: Api, clientId: number): Promise<string> {
  const c = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
  if (!c) throw new Error("Client not found");
  if (c.qboCustomerId) return c.qboCustomerId;
  const found = await api.query<{ Id: string }>(`select Id from Customer where DisplayName = '${quote(c.name)}'`);
  let id = found.QueryResponse.Customer?.[0]?.Id;
  if (!id) {
    const made = await api.call<{ Customer: { Id: string } }>("customer", {
      DisplayName: c.name,
      ...(c.email && { PrimaryEmailAddr: { Address: c.email } }),
      ...(c.phone && { PrimaryPhone: { FreeFormNumber: c.phone } }),
      ...(c.billingAddress && { BillAddr: { Line1: c.billingAddress } }),
    });
    id = made.Customer.Id;
  }
  await db.update(clients).set({ qboCustomerId: id }).where(eq(clients.id, c.id));
  return id;
}

const qboDay = (d: Date | null) => (d ?? new Date()).toISOString().slice(0, 10);

export async function syncInvoice(invoiceId: number): Promise<void> {
  const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, invoiceId) });
  if (!inv || inv.qboInvoiceId || inv.status === "draft" || inv.status === "void") return;
  const api = await client(inv.businessId);
  if (!api) return;
  const item = await serviceItem(api);
  const customer = await customerFor(api, inv.clientId);
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
  const Line: Record<string, unknown>[] = lines.map((l) =>
    l.unitCents < 0
      ? // A paid deposit comes off as a discount; QuickBooks won't take a negative item line.
        {
          DetailType: "DiscountLineDetail",
          Amount: (-l.unitCents * l.quantity) / 100,
          Description: l.description,
          DiscountLineDetail: { PercentBased: false },
        }
      : {
          DetailType: "SalesItemLineDetail",
          Amount: (l.unitCents * l.quantity) / 100,
          Description: l.description,
          SalesItemLineDetail: { ItemRef: { value: item }, Qty: l.quantity, UnitPrice: l.unitCents / 100 },
        },
  );
  // Routey works out sales tax itself, so it goes over as its own line and
  // the QuickBooks total matches the client's invoice.
  if (inv.taxCents > 0) {
    Line.push({
      DetailType: "SalesItemLineDetail",
      Amount: inv.taxCents / 100,
      Description: "Sales tax",
      SalesItemLineDetail: { ItemRef: { value: item }, Qty: 1, UnitPrice: inv.taxCents / 100 },
    });
  }
  const made = await api.call<{ Invoice: { Id: string } }>("invoice", {
    CustomerRef: { value: customer },
    DocNumber: String(inv.number),
    TxnDate: qboDay(inv.sentAt),
    ...(inv.dueAt && { DueDate: qboDay(inv.dueAt) }),
    ...(inv.note && { CustomerMemo: { value: inv.note.slice(0, 1000) } }),
    Line,
  });
  await db.update(invoices).set({ qboInvoiceId: made.Invoice.Id }).where(eq(invoices.id, inv.id));
  await log(inv.businessId, "quickbooks", true, `Invoice #${inv.number} sent to QuickBooks.`);
}

export async function syncPayment(paymentId: number): Promise<void> {
  const p = await db.query.payments.findFirst({ where: eq(payments.id, paymentId) });
  if (!p || p.qboPaymentId) return;
  const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, p.invoiceId) });
  if (!inv) return;
  if (!inv.qboInvoiceId) await syncInvoice(inv.id);
  const fresh = await db.query.invoices.findFirst({ where: eq(invoices.id, inv.id) });
  const api = await client(inv.businessId);
  if (!api || !fresh?.qboInvoiceId) return;
  const customer = await customerFor(api, inv.clientId);
  // Only the invoice amount is applied; a card convenience fee isn't income
  // on this invoice.
  const amount = Math.min(p.amountCents, inv.totalCents) / 100;
  const made = await api.call<{ Payment: { Id: string } }>("payment", {
    CustomerRef: { value: customer },
    TotalAmt: amount,
    TxnDate: qboDay(p.createdAt),
    Line: [{ Amount: amount, LinkedTxn: [{ TxnId: fresh.qboInvoiceId, TxnType: "Invoice" }] }],
  });
  await db.update(payments).set({ qboPaymentId: made.Payment.Id }).where(eq(payments.id, p.id));
  await log(inv.businessId, "quickbooks", true, `Payment on invoice #${inv.number} sent to QuickBooks.`);
}

// Sync calls from billing code never stop a send or a payment; problems go to
// the sync log on the Settings page instead.
export async function syncInvoiceQuietly(invoiceId: number) {
  try {
    await syncInvoice(invoiceId);
  } catch (e) {
    const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, invoiceId) });
    if (inv) await log(inv.businessId, "quickbooks", false, `Invoice #${inv.number}: ${(e as Error).message}`);
  }
}

export async function syncPaymentQuietly(paymentId: number) {
  try {
    await syncPayment(paymentId);
  } catch (e) {
    const p = await db.query.payments.findFirst({ where: eq(payments.id, paymentId) });
    if (p) await log(p.businessId, "quickbooks", false, `Payment ${p.id}: ${(e as Error).message}`);
  }
}

// Catches up anything that didn't go over: sent or paid invoices and payments
// without a QuickBooks id.
export async function syncAll(businessId: number): Promise<{ invoices: number; payments: number; failed: number }> {
  const all = await db.select().from(invoices).where(eq(invoices.businessId, businessId));
  const todo = all.filter((i) => !i.qboInvoiceId && (i.status === "sent" || i.status === "paid"));
  for (const inv of todo) await syncInvoiceQuietly(inv.id);
  const pays = (await db.select().from(payments).where(eq(payments.businessId, businessId))).filter((p) => !p.qboPaymentId);
  for (const p of pays) await syncPaymentQuietly(p.id);
  // Count what actually went over; failures are in the sync log.
  const after = await db.select().from(invoices).where(eq(invoices.businessId, businessId));
  const leftInvoices = after.filter((i) => todo.some((t) => t.id === i.id) && !i.qboInvoiceId).length;
  const afterPays = (await db.select().from(payments).where(eq(payments.businessId, businessId))).filter(
    (p) => pays.some((q) => q.id === p.id) && !p.qboPaymentId,
  ).length;
  return { invoices: todo.length - leftInvoices, payments: pays.length - afterPays, failed: leftInvoices + afterPays };
}

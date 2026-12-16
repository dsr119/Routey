import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, messages } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { audienceClients, audienceLabel, HOW_GROUPS, parseAudience } from "@/lib/audience";
import { shortDateIn } from "@/lib/dates";
import { sendGroupEmail } from "@/app/actions/messages";
import ActionForm from "@/components/ActionForm";

type Params = { client?: string; tag?: string; how?: string; all?: string; group?: string };

export default async function EmailClients({ searchParams }: { searchParams: Promise<Params> }) {
  const owner = await requireRole("owner");
  const p = await searchParams;
  // The group picker sends one value; turn it into the matching link.
  if (p.group !== undefined) {
    const at = p.group.indexOf(":");
    const kind = at < 0 ? p.group : p.group.slice(0, at);
    const value = at < 0 ? "" : p.group.slice(at + 1);
    if (kind === "tag" && value) redirect(`/owner/clients/email?tag=${encodeURIComponent(value)}`);
    if (kind === "how" && value) redirect(`/owner/clients/email?how=${encodeURIComponent(value)}`);
    if (kind === "all") redirect("/owner/clients/email?all=1");
    redirect("/owner/clients/email");
  }
  const audience = parseAudience(p);
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const list = audience ? await audienceClients(owner.businessId, audience) : [];
  const withEmail = list.filter((c) => c.email);
  const without = list.filter((c) => !c.email);
  const tags = await db
    .selectDistinct({ tag: sql<string>`unnest(${clients.tags})` })
    .from(clients)
    .where(and(eq(clients.businessId, owner.businessId), eq(clients.active, true)))
    .orderBy(sql`1`);
  const history = await db
    .select()
    .from(messages)
    .where(eq(messages.businessId, owner.businessId))
    .orderBy(desc(messages.createdAt))
    .limit(20);
  const groupValue = p.tag ? `tag:${p.tag}` : p.how ? `how:${p.how}` : p.all ? "all" : "";

  return (
    <>
      <div className="page-head">
        <h1>Email clients</h1>
      </div>
      <div className="split">
        <section>
          {audience?.kind === "client" ? (
            <p>
              To <b>{list[0]?.name ?? "this client"}</b>
              {list[0] && !list[0].email && <span className="error"> (no email on file)</span>}.{" "}
              <Link href="/owner/clients/email">Email a group instead</Link>
            </p>
          ) : (
            <form className="row tight" style={{ alignItems: "flex-end", marginBottom: 16 }} action="/owner/clients/email">
              <label style={{ flex: 1, margin: 0 }}>
                Send to
                <select name="group" defaultValue={groupValue}>
                  <option value="">Pick a group</option>
                  <option value="all">All active clients</option>
                  {Object.entries(HOW_GROUPS).map(([k, l]) => (
                    <option key={k} value={`how:${k}`}>
                      {l}
                    </option>
                  ))}
                  {tags.map(({ tag }) => (
                    <option key={tag} value={`tag:${tag}`}>
                      Tagged {tag}
                    </option>
                  ))}
                </select>
              </label>
              <button className="secondary">Pick</button>
            </form>
          )}

          {audience && (
            <>
              {audience.kind !== "client" && (
                <p className="hint">
                  {audienceLabel(audience)}: {withEmail.length} with email
                  {without.length > 0 && `, ${without.length} without (they won't get it)`}.
                </p>
              )}
              {withEmail.length > 0 && (
                <ActionForm action={sendGroupEmail} submit={`Send to ${withEmail.length}`}>
                  {p.client && <input type="hidden" name="client" value={p.client} />}
                  {p.tag && <input type="hidden" name="tag" value={p.tag} />}
                  {p.how && <input type="hidden" name="how" value={p.how} />}
                  {p.all && <input type="hidden" name="all" value="1" />}
                  <label>
                    Subject
                    <input name="subject" maxLength={200} required />
                  </label>
                  <label>
                    Message
                    <textarea name="body" rows={8} required />
                  </label>
                  <p className="hint">
                    Each client gets their own email, signed with your business name. Replies go to{" "}
                    {biz?.email ?? "your business email (set it in Settings)"}.
                  </p>
                </ActionForm>
              )}
            </>
          )}
        </section>

        <aside className="rail">
          <section className="ruled">
            <h2 className="label">Sent</h2>
            {history.length === 0 ? (
              <p className="hint">Nothing yet.</p>
            ) : (
              <ul className="rail-list">
                {history.map((m) => (
                  <li key={m.id}>
                    <b>{m.subject}</b>
                    <div className="hint">
                      {shortDateIn(tz, m.createdAt)} &middot; {m.audience} &middot; {m.sentCount} sent
                      {m.failedCount > 0 && <span className="error">, {m.failedCount} failed</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

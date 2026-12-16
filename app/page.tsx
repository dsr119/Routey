import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { signupAllowed } from "@/app/actions/auth";
import LoginForms from "@/components/LoginForms";
import { RouteMark } from "@/components/Brand";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));
  const canSignUp = await signupAllowed();

  return (
    <div className="login">
      <aside className="login-side">
        <span className="brand">
          <RouteMark size={32} />
          Routey
        </span>
        <p>
          Crews: your route for today. Clients: where the crew is and what you owe. Owners: everything else.
        </p>
      </aside>
      <main className="login-main">
        <div>
          <h1>Log in</h1>
          <LoginForms />
          {canSignUp && (
            <p className="muted" style={{ marginTop: 24 }}>
              New business? <Link href="/setup">Set up your account</Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

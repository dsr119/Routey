"use client";

import { useActionState, useState } from "react";
import { ownerLogin, pinLogin } from "@/app/actions/auth";

export default function LoginForms() {
  const [pinState, pinAction, pinPending] = useActionState(pinLogin, undefined);
  const [ownerState, ownerAction, ownerPending] = useActionState(ownerLogin, undefined);
  const [tab, setTab] = useState<"pin" | "owner">("pin");

  return (
    <>
      <div className="seg" role="tablist" aria-label="Who is logging in">
        <button
          type="button"
          role="tab"
          id="tab-pin"
          aria-selected={tab === "pin"}
          aria-controls="panel-pin"
          onClick={() => setTab("pin")}
        >
          Crew or client
        </button>
        <button
          type="button"
          role="tab"
          id="tab-owner"
          aria-selected={tab === "owner"}
          aria-controls="panel-owner"
          onClick={() => setTab("owner")}
        >
          Owner
        </button>
      </div>

      <div id="panel-pin" role="tabpanel" aria-labelledby="tab-pin" hidden={tab !== "pin"}>
        <form action={pinAction}>
          {pinState?.error && (
            <p className="error" role="alert">
              {pinState.error}
            </p>
          )}
          <label>
            ID number <span className="hint">7 digits</span>
            <input
              className="code"
              name="loginId"
              inputMode="numeric"
              autoComplete="username"
              maxLength={7}
              pattern="[0-9]*"
              required
            />
          </label>
          <label>
            PIN <span className="hint">6 digits</span>
            <input
              className="code"
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              maxLength={6}
              required
            />
          </label>
          <button className="big" disabled={pinPending}>
            Log in
          </button>
        </form>
      </div>

      <div id="panel-owner" role="tabpanel" aria-labelledby="tab-owner" hidden={tab !== "owner"}>
        <form action={ownerAction}>
          {ownerState?.error && (
            <p className="error" role="alert">
              {ownerState.error}
            </p>
          )}
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="big" disabled={ownerPending}>
            Log in
          </button>
        </form>
      </div>
    </>
  );
}

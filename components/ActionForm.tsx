"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";

export type ActionResult = { error?: string; message?: string } | undefined;

// A form wired to a server action that can return an error or a message.
// Clears its inputs after a successful save unless keep is set.
export default function ActionForm({
  action,
  submit,
  children,
  className = "",
  keep = false,
  secondary = false,
  buttonClass,
  thumb = false,
  id,
}: {
  action: (state: ActionResult, form: FormData) => Promise<ActionResult>;
  submit: string;
  children: React.ReactNode;
  className?: string;
  keep?: boolean;
  secondary?: boolean;
  buttonClass?: string;
  // Keep the button within thumb reach at the bottom of the screen.
  thumb?: boolean;
  id?: string;
}) {
  const [state, run, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state && !state.error && !keep) ref.current?.reset();
  }, [state, keep]);

  return (
    <form
      id={id}
      className={className}
      ref={ref}
      // Submitting by hand keeps typed values when the save fails.
      // (A plain action prop makes React clear the form every time.)
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
    >
      {state?.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state?.message && (
        <p className="notice" role="status">
          {state.message}
        </p>
      )}
      {children}
      {thumb ? (
        <div className="thumb">
          <button disabled={pending} className={buttonClass ?? "big"}>
            {submit}
          </button>
        </div>
      ) : (
        <button disabled={pending} className={[secondary ? "secondary" : "", buttonClass ?? ""].join(" ").trim() || undefined}>
          {submit}
        </button>
      )}
    </form>
  );
}

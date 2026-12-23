"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signIn, signUp, type FormState } from "@/app/actions";

export function AuthForm({ mode, next }: { mode: "signin" | "signup"; next?: string | null }) {
  const keep = next ? `?next=${next}` : "";
  const [state, action, pending] = useActionState<FormState, FormData>(
    mode === "signup" ? signUp : signIn,
    {},
  );
  return (
    <form action={action}>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      {mode === "signup" ? (
        <div className="field">
          <label htmlFor="name">Name</label>
          <input id="name" name="name" type="text" autoComplete="name" required />
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" inputMode="email" required />
      </div>
      {mode === "signup" ? (
        <div className="field">
          <label htmlFor="phone">Mobile number</label>
          <input id="phone" name="phone" type="tel" autoComplete="tel" aria-describedby="phone-hint" required />
          <p className="hint" id="phone-hint">
            Not shown to other users.
          </p>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="password">
          Password {mode === "signup" ? <span className="hint">at least 8 characters</span> : null}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          minLength={mode === "signup" ? 8 : undefined}
          required
        />
      </div>
      <button className="btn is-wide" type="submit" disabled={pending}>
        {mode === "signup" ? "Create account" : "Sign in"}
      </button>
      <p className="small muted" style={{ marginTop: 16, textAlign: "center" }}>
        {mode === "signup" ? (
          <>
            Already have an account? <Link href={`/login${keep}`}>Sign in</Link>
          </>
        ) : (
          <>
            New here? <Link href={`/signup${keep}`}>Create an account</Link>
          </>
        )}
      </p>
    </form>
  );
}

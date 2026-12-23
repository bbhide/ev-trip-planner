"use client";

import { useActionState } from "react";
import { updatePhoneAction, type FormState } from "@/app/actions";

/** Add or change the account's phone number, on the You tab. */
export function PhoneForm({ phone }: { phone: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updatePhoneAction, {});
  return (
    <form action={action} className="panel">
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <label htmlFor="phone">Mobile number</label>
      <div className="inline-field">
        <input key={phone} id="phone" name="phone" type="tel" autoComplete="tel" defaultValue={phone ?? ""} required />
        <button type="submit" className="btn" disabled={pending}>
          {phone ? "Change number" : "Add number"}
        </button>
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        Not shown to other users.
      </p>
    </form>
  );
}

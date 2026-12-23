import { redirect } from "next/navigation";
import { signOut } from "../actions";
import { PhoneForm } from "@/components/phone-form";
import { SavedBrief } from "@/components/saved-brief";
import { SavedPlaces } from "@/components/saved-places";
import { ASSISTANT_MODEL, assistantConfigured } from "@/lib/assistant";
import { currentUser } from "@/lib/auth";
import { loadBrief } from "@/lib/garage";
import { listPlaces } from "@/lib/places";

export default async function YouPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const connected = assistantConfigured();
  return (
    <>
      <header className="screen-head">
        <h1>{user.name}</h1>
        <p className="muted">{user.email}</p>
      </header>
      <div className="screen">
        <h2 className="section-title">Your usual trip</h2>
        <SavedBrief initial={loadBrief(user.id)} />

        <h2 className="section-title">Saved places</h2>
        <SavedPlaces initial={listPlaces(user.id)} />

        <h2 className="section-title">Phone</h2>
        <PhoneForm phone={user.phone} />

        <h2 className="section-title">Trip assistant</h2>
        <div className="panel">
          <strong>{connected ? "Connected" : "Not connected"}</strong>
          <p className="small muted" style={{ marginTop: 4 }}>
            {connected
              ? `Uses ${ASSISTANT_MODEL} to understand what you type. It changes the brief and runs the planner for you; every number still comes from the planner.`
              : "Add an Anthropic API key as ANTHROPIC_API_KEY in .env.local and restart the app. Planning from the form works without it."}
          </p>
        </div>

        <form action={signOut} style={{ marginTop: 24 }}>
          <button type="submit" className="btn-quiet">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}

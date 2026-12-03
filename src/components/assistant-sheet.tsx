"use client";

import { useEffect, useRef, useState } from "react";
import { SendIcon } from "./icons";
import { Sheet } from "./sheet";
import type { AssistantEvent, ChatTurn, TripDraft } from "@/lib/assistant";
import { localStamp } from "@/lib/format";
import type { TripBrief } from "@/lib/planner/brief";
import type { PlannedTrip } from "@/lib/trips";

export interface ChatItem extends ChatTurn {
  /** Set on an assistant message that produced a plan. */
  planTitle?: string;
}

/**
 * Chat with the trip assistant. It reads free text and drives the same brief
 * and planner the form uses, so anything it changes shows up in the app.
 */
export function AssistantSheet({
  available,
  chat,
  setChat,
  brief,
  draft,
  garageId,
  tripId,
  onBrief,
  onPlan,
  onShowTrip,
  onClose,
}: {
  available: boolean;
  chat: ChatItem[];
  setChat: (update: (items: ChatItem[]) => ChatItem[]) => void;
  brief: TripBrief;
  draft: TripDraft;
  garageId: number;
  tripId: number | null;
  onBrief: (b: TripBrief) => void;
  onPlan: (trip: PlannedTrip) => void;
  onShowTrip: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [chat, status]);

  const suggestions = tripId
    ? ["Which stop is the riskiest, and what is my backup?", "What if I leave two hours earlier?", "Can I reach before 10 am?"]
    : [
        "Mumbai to Khatu Shyam this Saturday at 6 am, my parents are coming, no rush",
        "Pune to Goa tomorrow morning, just two of us, keep it quick",
        "How much range do I lose at 110 km/h compared with 90?",
      ];

  async function send(message: string) {
    const said = message.trim();
    if (!said || busy) return;
    const history: ChatItem[] = [...chat, { role: "user", text: said }];
    setChat(() => [...history, { role: "assistant", text: "" }]);
    setText("");
    setBusy(true);
    setError("");
    setStatus("Thinking");
    const patchLast = (change: (item: ChatItem) => ChatItem) =>
      setChat((items) => items.map((item, i) => (i === items.length - 1 ? change(item) : item)));
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          history: history.map(({ role, text: t }) => ({ role, text: t })),
          brief,
          draft,
          garageId,
          tripId,
          now: localStamp(new Date()),
        }),
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "The assistant could not be reached.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as AssistantEvent;
          if (event.type === "text") {
            setStatus("");
            patchLast((item) => ({ ...item, text: item.text + event.delta }));
          } else if (event.type === "status") setStatus(event.text);
          else if (event.type === "brief") onBrief(event.brief);
          else if (event.type === "plan") {
            onPlan(event.trip);
            patchLast((item) => ({ ...item, planTitle: event.trip.title }));
          } else if (event.type === "error") setError(event.message);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assistant could not be reached.");
    } finally {
      setBusy(false);
      setStatus("");
      // Drop the placeholder if nothing was said.
      setChat((items) => items.filter((item, i) => i !== items.length - 1 || item.text.trim() || item.planTitle));
    }
  }

  return (
    <Sheet
      title="Trip assistant"
      onClose={onClose}
      tall
      footer={
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            rows={1}
            value={text}
            placeholder={available ? "Describe the trip or ask a question" : "Assistant not connected"}
            aria-label="Message the assistant"
            disabled={!available || busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
          />
          <button className="btn" type="submit" aria-label="Send" disabled={!available || busy || !text.trim()}>
            <SendIcon />
          </button>
        </form>
      }
    >
      {!available ? (
        <div className="notice">
          <strong>The assistant is not connected yet.</strong> Add an Anthropic API key as
          ANTHROPIC_API_KEY in .env.local and restart the app. Planning from the form works
          without it.
        </div>
      ) : null}

      {chat.length === 0 ? (
        <>
          <p>
            Tell me about the drive in your own words. I fill in the trip brief, run the planner
            and point out what needs your attention. The numbers always come from the planner, not
            from me.
          </p>
          <div className="suggest">
            {suggestions.map((s) => (
              <button key={s} type="button" disabled={!available || busy} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="chat" aria-live="polite">
        {chat.map((item, i) => (
          <div key={i} style={{ display: "contents" }}>
            {item.text.trim() ? (
              <div className={`bubble ${item.role === "user" ? "is-user" : "is-assistant"}`}>{item.text.trim()}</div>
            ) : null}
            {item.planTitle ? (
              <div className="chat-card">
                <span>
                  <strong>Plan ready</strong>
                  <br />
                  <span className="small muted">{item.planTitle}</span>
                </span>
                <button type="button" className="btn" onClick={onShowTrip}>
                  See itinerary
                </button>
              </div>
            ) : null}
          </div>
        ))}
        {status ? <p className="chat-status">{status}…</p> : null}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div ref={end} />
      </div>
    </Sheet>
  );
}

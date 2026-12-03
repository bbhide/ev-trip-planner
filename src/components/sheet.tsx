"use client";

import { useEffect, useRef } from "react";
import { CloseIcon } from "./icons";

/**
 * A panel that slides up from the bottom of the screen, the way pickers do in
 * phone apps. Closes on the backdrop, the close button or Escape.
 */
export function Sheet({
  title,
  onClose,
  children,
  tall = false,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Use nearly the whole screen: for search and chat. */
  tall?: boolean;
  footer?: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panel}
        className={`sheet ${tall ? "is-tall" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

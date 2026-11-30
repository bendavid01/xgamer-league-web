"use client";
import { useEffect, useRef, useState } from "react";
import type { Act } from "../types";

/**
 * Runs an OM action whose refusal is shown beside the form that sent it,
 * so an admin scrolled down to a button never misses the reason.
 */
export function useInlineAct(act: Act) {
  const [error, setError] = useState("");
  const run = (value: Record<string, unknown>, done?: string) => {
    setError("");
    return act(value, done, { onError: setError });
  };
  return { error, setError, run };
}

/** The refusal, right under the control that failed; scrolled into view. */
export function InlineError({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!message || !ref.current) return;
    ref.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    ref.current.focus({ preventScroll: true });
  }, [message]);
  if (!message) return null;
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="notice text-amber-200 !mt-3"
    >
      {message}
    </p>
  );
}

/** Plain-English reason for a main-admin decision, recorded in the activity log. */
export function ReasonField({
  value,
  onChange,
  label = "Reason (recorded in the activity log)",
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <label className="block">
      {label}
      <textarea
        className="control-input"
        rows={2}
        minLength={10}
        maxLength={300}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="block text-xs text-slate-400">
        At least 10 characters. Leave phone numbers, codes and credentials out.
      </span>
    </label>
  );
}

export const reasonOk = (reason: string) => reason.trim().length >= 10;

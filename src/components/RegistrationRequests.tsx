"use client";

import { useState } from "react";
import Link from "next/link";
import type { PendingNewPlayerRegistration } from "@/lib/new-player-registration";
import type { PendingReturningRegistration } from "@/lib/returning-registration";

type Submit = (
  value: Record<string, unknown>,
  message: string,
) => Promise<boolean>;

function VerificationFields({ returning = true }: { returning?: boolean }) {
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          name="identityVerified"
          required
          className="mt-1"
        />
        {returning
          ? "I independently verified that this person owns the existing XG identity."
          : "I independently verified the player's identity and checked their application details."}
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          name="contactVerified"
          required
          className="mt-1"
        />
        I verified that this person controls their WhatsApp number.
      </label>
    </div>
  );
}

function ReasonField({ rejecting }: { rejecting?: boolean }) {
  return (
    <label className="block">
      {rejecting ? "Reason for rejecting" : "How did you verify the player?"}
      <textarea
        className="control-input"
        name="reason"
        rows={2}
        required
        minLength={10}
        maxLength={300}
      />
      <span className="block text-xs text-slate-400">
        Leave phone numbers, verification codes and credentials out of this
        note.
      </span>
    </label>
  );
}

function verification(data: FormData) {
  return {
    identityVerified: data.get("identityVerified") === "on",
    contactVerified: data.get("contactVerified") === "on",
  };
}

/**
 * Existing records with the applicant's name (each must be checked) or team
 * (information only: many teams are real club names). Nothing is ever merged.
 */
function PossibleMatches({
  request,
}: {
  request: PendingNewPlayerRegistration;
}) {
  const sameName = request.possibleMatches.filter((m) => m.sameName);
  const teamOnly = request.possibleMatches.filter((m) => !m.sameName);
  if (!sameName.length && !teamOnly.length) return null;
  const link = (m: PendingNewPlayerRegistration["possibleMatches"][number]) => (
    <Link
      href={`/players/${m.code}`}
      target="_blank"
      rel="noopener noreferrer"
      className="om-link"
    >
      {m.code}
    </Link>
  );
  return (
    <div className="notice space-y-2">
      {sameName.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="font-semibold">
            Possible existing identity: same gaming name
          </legend>
          <p className="text-xs">
            If the applicant already has an XG ID, reject this application and
            add them under Returning players. Tick each record only after you
            confirmed it is a different person.
          </p>
          {sameName.map((m) => (
            <label key={m.code} className="flex items-start gap-2">
              <input
                type="checkbox"
                name="distinct"
                value={m.code}
                required
                className="mt-1"
              />
              <span>
                Not the same person as {link(m)} · {m.name}
                {m.team ? ` · ${m.team}` : ""}
                {m.retired ? " · removed record" : ""}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {teamOnly.length > 0 && (
        <p className="text-xs">
          Same team name on record (for information):{" "}
          {teamOnly.map((m, i) => (
            <span key={m.code}>
              {i > 0 && ", "}
              {link(m)} {m.name}
              {m.retired ? " (removed record)" : ""}
            </span>
          ))}
          {request.moreMatches > 0 && ` and ${request.moreMatches} more`}.
        </p>
      )}
    </div>
  );
}

function VerifiedPhoneField({ help }: { help: string }) {
  return (
    <label className="block">
      Independently verified WhatsApp number
      <input
        className="control-input"
        type="tel"
        autoComplete="off"
        name="verifiedPhone"
        required
        maxLength={32}
      />
      <span className="block text-xs text-slate-400">{help}</span>
    </label>
  );
}

/** Tier of a first-time application (requests from before 014 are registered). */
function TierBadge({ request }: { request: PendingNewPlayerRegistration }) {
  return request.tier === "guest" ? (
    <span className="om-tier om-tier-guest">Guest</span>
  ) : (
    <span className="om-tier om-tier-xg">Registered XG</span>
  );
}

/** What approving does to the XG ID sequence and the player login. */
function ApprovalOutcome({
  request,
  nextXgId,
}: {
  request: PendingNewPlayerRegistration;
  nextXgId?: string | null;
}) {
  if (request.tier === "guest")
    return (
      <p className="notice text-sm">
        Guest approval mints no XG ID. The player appears only in this
        tournament&apos;s fixtures and standings.
      </p>
    );
  return (
    <p className="notice text-sm">
      {nextXgId && (
        <>
          <span className="om-next-id">Next XG ID: {nextXgId}</span>{" "}
        </>
      )}
      The XG ID is assigned when you click Approve
      {nextXgId ? " (another approval first can take this number)" : ""}. Their
      player login stays off until they redeem a claim code: issue one from
      Edit player details and send it to the WhatsApp number you verified.
    </p>
  );
}

function ReviewRequest({
  request,
  rosterOpen,
  act,
  nextXgId,
}: {
  request: PendingReturningRegistration | PendingNewPlayerRegistration;
  rosterOpen: boolean;
  act: Submit;
  nextXgId?: string | null;
}) {
  const [rejecting, setRejecting] = useState(false);
  const reject = rejecting || !rosterOpen;
  const returning = "code" in request;
  return (
    <details className="om-card">
      <summary className="cursor-pointer">
        <strong>{returning ? request.code : request.name}</strong>
        {!returning && (
          <>
            {" "}
            <TierBadge request={request} />
          </>
        )}{" "}
        · {request.team} ·{" "}
        <time dateTime={request.createdAt} className="text-slate-400">
          {new Date(request.createdAt).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}
        </time>
      </summary>
      <form
        className="mt-4 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const decision = {
            ...(returning
              ? { requestId: request.id }
              : { reference: request.reference }),
            reason: data.get("reason"),
          };
          if (reject) {
            void act(
              {
                action: returning ? "returning.reject" : "newPlayer.reject",
                ...decision,
              },
              returning
                ? "Returning-player request rejected."
                : "New-player application rejected.",
            );
          } else {
            void act(
              {
                action: returning ? "returning.approve" : "newPlayer.approve",
                ...decision,
                ...verification(data),
                verifiedPhone: data.get("verifiedPhone"),
                ...(returning
                  ? {}
                  : { confirmedDistinctFrom: data.getAll("distinct") }),
              },
              returning
                ? "Returning player approved under their existing XG ID."
                : "New player approved.",
            );
          }
        }}
      >
        {returning ? (
          <Link
            href={`/players/${request.code}`}
            target="_blank"
            rel="noopener noreferrer"
            className="om-link"
          >
            View player history for {request.code} ↗
          </Link>
        ) : (
          <>
            <p className="text-sm">
              Application reference{" "}
              <code className="break-all">{request.reference}</code>
            </p>
            {request.tier !== "guest" && (
              <p className="text-sm">
                Requested display nickname:{" "}
                <strong>
                  {request.nickname ?? "none (chosen when they claim their account)"}
                </strong>
                {request.nickname && (
                  <span className="text-slate-400">
                    {" "}
                    · from the earlier signup form: reserved on approval if
                    still free; the player confirms or replaces it when they
                    claim their account
                  </span>
                )}
              </p>
            )}
          </>
        )}
        {rosterOpen && (
          <label className="block">
            Decision
            <select
              className="control-input"
              value={rejecting ? "reject" : "approve"}
              onChange={(event) =>
                setRejecting(event.currentTarget.value === "reject")
              }
            >
              <option value="approve">Approve verified player</option>
              <option value="reject">Reject request</option>
            </select>
          </label>
        )}
        {!reject && (
          <>
            {!returning && (
              <ApprovalOutcome request={request} nextXgId={nextXgId} />
            )}
            {!returning && <PossibleMatches request={request} />}
            <VerifiedPhoneField
              help={
                returning
                  ? "Organizer Manager checks this number against the request and the number on file for this XG ID. A changed number needs a WhatsApp number change first."
                  : "Organizer Manager checks this number against the submitted application and existing records."
              }
            />
            <VerificationFields returning={returning} />
          </>
        )}
        <ReasonField key={reject ? "reject" : "approve"} rejecting={reject} />
        <button className={reject ? "button-secondary" : "button-primary"}>
          {reject ? "Reject request" : "Approve entry"}
        </button>
      </form>
    </details>
  );
}

export function NewPlayerApplications({
  requests,
  rosterOpen,
  act,
  nextXgId,
}: {
  requests: PendingNewPlayerRegistration[];
  rosterOpen: boolean;
  act: Submit;
  /** Preview of the next XG ID (main admins only); assigned on approval. */
  nextXgId?: string | null;
}) {
  return (
    <section
      className="panel p-4 md:p-7 space-y-5"
      aria-labelledby="new-applications-title"
    >
      <h3 id="new-applications-title" className="text-xl font-bold">
        Pending new-player applications
      </h3>
      {requests.length ? (
        <>
          <p className="text-sm text-slate-400">
            Ask the applicant for their reference. Verify their identity,
            details and control of their WhatsApp number before approving.
          </p>
          {!rosterOpen && (
            <p className="notice">
              The roster is locked. Pending applications can still be rejected.
            </p>
          )}
          <ul className="space-y-3">
            {requests.map((request) => (
              <li key={request.reference}>
                <ReviewRequest
                  request={request}
                  rosterOpen={rosterOpen}
                  act={act}
                  nextXgId={nextXgId}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-slate-400">No pending applications.</p>
      )}
    </section>
  );
}

export default function ReturningPlayers({
  requests,
  rosterOpen,
  act,
}: {
  requests: PendingReturningRegistration[];
  rosterOpen: boolean;
  act: Submit;
}) {
  return (
    <section
      className="panel p-4 md:p-7 space-y-5"
      aria-labelledby="returning-title"
    >
      <h3 id="returning-title" className="text-xl font-bold">
        Pending returning-player requests
      </h3>
      <p className="text-sm text-slate-400">
        Verify ownership using independent evidence, such as an established
        organizer contact or a live identity check. The number must also be the
        one on file for that XG ID, but a matching XG ID and phone number alone
        are insufficient.
      </p>
      {!rosterOpen && (
        <p className="notice">
          The roster is locked. Pending requests can still be rejected.
        </p>
      )}
      {requests.length ? (
        <ul className="space-y-3">
          {requests.map((request) => (
            <li key={request.id}>
              <ReviewRequest
                request={request}
                rosterOpen={rosterOpen}
                act={act}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate-400">No pending requests.</p>
      )}
      {rosterOpen && (
        <details className="om-card">
          <summary className="cursor-pointer font-semibold">
            Add a verified existing player or restore a removed entry
          </summary>
          <form
            className="mt-4 space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              const success = await act(
                {
                  action: "returning.add",
                  xgId: data.get("xgId"),
                  teamName: data.get("teamName"),
                  verifiedPhone: data.get("verifiedPhone"),
                  ...verification(data),
                  reason: data.get("reason"),
                },
                "Verified player added under their existing XG ID.",
              );
              if (success) form.reset();
            }}
          >
            <label className="block">
              Verified permanent XG ID
              <input
                className="control-input"
                name="xgId"
                required
                maxLength={16}
                placeholder="XG-0007"
                autoComplete="off"
              />
            </label>
            <label className="block">
              Team for this tournament
              <input
                className="control-input"
                name="teamName"
                required
                minLength={2}
                maxLength={40}
                autoComplete="off"
              />
            </label>
            <VerifiedPhoneField help="Must be the number on file for this XG ID. If the player was removed from this tournament earlier, their entry is restored with its recorded team." />
            <VerificationFields />
            <ReasonField />
            <button className="button-primary">Add player</button>
          </form>
        </details>
      )}
    </section>
  );
}

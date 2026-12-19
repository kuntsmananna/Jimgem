"use client";

import { useState } from "react";
import { Phone, Mail, Link2, Users, Archive, UserRound } from "lucide-react";
import type { Client } from "@/lib/clients";
import { Modal } from "@/components/Modal";
import { currency } from "@/lib/money";
import { Field, TextInput } from "@/components/Field";
import { LastEdited } from "@/components/LastEdited";
import { EventTypeChip } from "@/components/orders/EventTypeChip";
import { formatOrderDate } from "@/lib/orderTypes";
import type { ClientDocumentLine, ClientOrderLine } from "./ClientsClient";
import { JellyHop } from "@/components/JellyLoader";
import { sendWrite } from "@/components/saveError";
import { sameClientName, typedNameLooksLike } from "@/lib/clientName";



/**
 * One client: their details, editable, and every order they have placed.
 *
 * Phone and email are edited here because this is where they are looked
 * at. They are also what links a client to SUMIT — its customers carry an
 * email but no phone, and its API cannot be searched at all, so what is
 * typed here is what makes a match possible later.
 */
export function ClientModal({
  client,
  orders,
  documents,
  similar,
  others = [],
  onClose,
  onSaved,
}: {
  /**
   * Null for a client being added from the Clients page rather than one on
   * file. The same card, so the fields cannot drift between adding and
   * editing; everything that describes a client's history — the counts,
   * their orders, SUMIT, Archive, the last-edited caption — is drawn only
   * once there is a history to describe.
   */
  client: Client | null;
  /**
   * Only what the card draws. Narrower than `ClientOrderLine` on purpose:
   * the Orders page builds these from the orders already on screen, and a
   * wider type would have it synthesising fields nothing here reads.
   */
  orders: Pick<ClientOrderLine, "key" | "date" | "customer" | "customerType" | "balance">[];
  /**
   * Omit where they are not loaded — the Orders page opens this card
   * without a SUMIT read. The section then disappears rather than
   * reporting "nothing synced yet", which would be a different claim.
   */
  documents?: ClientDocumentLine[];
  /** Clients whose names look like longer or shorter forms of this one. */
  similar: Client[];
  /**
   * Everyone already on file, for a new client only: an exact name match
   * is refused (it would be a second row SUMIT could never tell from the
   * first — see clientName.ts) and a near one is pointed out, the same two
   * answers the order form's picker gives.
   */
  others?: Client[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState({
    name: client?.name ?? "",
    phone: client?.phone ?? "",
    email: client?.email ?? "",
    source: client?.source ?? "",
    notes: client?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  // Why the last save or archive did not go through. The card stays open
  // holding the edit — closing it as if saved was the bug.
  const [failed, setFailed] = useState<string | null>(null);

  const existing = client === null ? others.find((other) => sameClientName(other.name, draft.name)) : undefined;
  const nearby =
    client === null && draft.name.trim() && !existing
      ? others.filter((other) => typedNameLooksLike(draft.name, other.name))
      : [];

  async function save() {
    // An exact match is already said above the buttons, and Add is
    // disabled while it stands — saying it a second time here was noise.
    if (!draft.name.trim() || existing) return;
    setBusy(true);
    setFailed(null);
    const { error } = await sendWrite("client", client ? `/api/clients/${client.id}` : "/api/clients", {
      method: client ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      // The version the card was opened on (v0.107): two people editing one
      // client used to have the later save take the earlier one's edits.
      body: JSON.stringify(client ? { ...draft, expectedUpdatedAt: client.updatedAt } : draft),
    });
    setBusy(false);
    if (error) {
      setFailed(error);
      return;
    }
    onSaved();
  }

  /**
   * Archive, never delete — the rule every owner-managed list follows.
   * Orders point at their client, so a hard delete would either orphan
   * them or cascade and take real history with it. Archiving takes the
   * client off this list and out of the order form's picker, and leaves
   * every order they placed exactly as recorded; Settings → Data →
   * Archived is where they come back from.
   */
  async function archive() {
    if (!client) return;
    if (
      !confirm(
        `Archive "${client.name}"?\n\nThey leave the client list and the order form's picker. Their orders keep them exactly as recorded, and Settings → Data → Archived is where they come back from.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setFailed(null);
    const { error } = await sendWrite("client", `/api/clients/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // `archive`, the key the settings routes already use for the other
      // eight lists — one convention rather than two.
      body: JSON.stringify({ archive: true }),
    });
    setBusy(false);
    if (error) {
      setFailed(error);
      return;
    }
    onSaved();
  }

  return (
    // The mark says which kind of popup this is — a client card can open
    // on top of an order form, and both are a band with a name on it.
    <Modal
      title={client ? client.name : "New client"}
      privateTitle={client !== null}
      icon={<UserRound size={17} />}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {/* Stacked on a phone: three of these inside a `max-w-lg` dialog
            is about 95px each at 390, which will not hold a phone number
            at the 16px every field is there. */}
        <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
          <Field label="Name">
            <TextInput
              data-private
              autoFocus={client === null}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label="Phone">
            <TextInput
              data-private
              value={draft.phone}
              onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              placeholder="050…"
            />
          </Field>
          <Field label="Email">
            <TextInput
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              placeholder="name@example.com"
            />
          </Field>
        </div>
        {/* Free text, not a list of channels: the useful answer is usually
            a sentence ("saw us at Noa's wedding"), and a fixed list would
            file it under whichever bucket is nearest and lose it. */}
        <Field label="Where they came from">
          <TextInput
            value={draft.source}
            onChange={(e) => setDraft({ ...draft, source: e.target.value })}
            placeholder="Instagram, Google, a friend…"
          />
        </Field>
        <Field label="Notes">
          <TextInput value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </Field>

        {client === null && (existing || nearby.length > 0) && (
          <p className="rounded-lg bg-tile-peach px-3 py-2 text-xs font-medium text-ink">
            {existing
              ? `${existing.name} is already on the list — open them from the list instead.`
              : `Possibly the same client as ${nearby.map((other) => other.name).join(", ")} — check before adding.`}
          </p>
        )}

        {client && (
        <>
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-soft">
          <span className="flex items-center gap-1">
            <Users size={12} />
            {orders.length} {orders.length === 1 ? "order" : "orders"}
          </span>
          {client.phone && (
            <span className="flex items-center gap-1">
              <Phone size={12} />
              <span data-private>{client.phone}</span>
            </span>
          )}
          {client.email && (
            <span className="flex items-center gap-1">
              <Mail size={12} />
              {client.email}
            </span>
          )}
          <span className="flex items-center gap-1">
            <Link2 size={12} />
            {client.sumitCustomerId ? `SUMIT #${client.sumitCustomerId}` : "not linked to SUMIT yet"}
          </span>
        </div>

        {similar.length > 0 && (
          <p className="rounded-lg bg-tile-peach px-3 py-2 text-xs font-medium text-ink">
            Possibly the same client as {similar.map((other) => other.name).join(", ")} — if so, rename one to
            match and their orders can be pointed at it.
          </p>
        )}

        <div className="max-h-56 overflow-auto rounded-xl border border-line">
          {orders.map((line) => (
            <div key={line.key} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
              <span className="w-16 shrink-0 text-xs text-ink-soft tabular-nums">
                {formatOrderDate(line.date)}
              </span>
              <span data-private className="min-w-0 flex-1 truncate text-sm text-ink">{line.customer}</span>
              {line.customerType && <EventTypeChip value={line.customerType} />}
              {line.balance > 0 && (
                <span className="shrink-0 text-xs font-semibold text-ink tabular-nums">
                  {currency(line.balance)} due
                </span>
              )}
            </div>
          ))}
          {orders.length === 0 && <p className="px-3 py-4 text-sm text-ink-soft">No orders yet.</p>}
        </div>

        {/*
          What SUMIT holds for them. Read from the local mirror, so this
          shows whatever the last sync saw rather than costing a call every
          time a client is opened. A payment link is offered on anything
          still open — it is the fastest way to chase money, and SUMIT puts
          one on every document it issues.
        */}
        {documents !== undefined && (
        <div className="flex flex-col gap-1">
          <span className="text-[10px] font-bold tracking-[0.1em] text-ink-soft uppercase">SUMIT documents</span>
          <div className="max-h-40 overflow-auto rounded-xl border border-line">
            {documents.map((document) => (
              <div
                key={document.documentId}
                className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0"
              >
                <span className="w-16 shrink-0 text-xs text-ink-soft tabular-nums">
                  {document.date ? formatOrderDate(document.date) : "—"}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink">
                  {document.type}
                  {document.documentNumber !== null && (
                    <span className="text-ink-soft"> #{document.documentNumber}</span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-semibold text-ink tabular-nums">
                  {currency(document.value)}
                </span>
                {document.bucket !== "revenue" && document.isClosed && (
                  <span className="shrink-0 text-[11px] font-semibold text-accent">paid</span>
                )}
                {document.paymentUrl && !document.isClosed && (
                  <a
                    href={document.paymentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-[11px] font-semibold text-accent hover:underline"
                  >
                    pay link
                  </a>
                )}
                {document.downloadUrl && (
                  <a
                    href={document.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-[11px] font-semibold text-ink-soft hover:text-ink"
                  >
                    PDF
                  </a>
                )}
              </div>
            ))}
            {documents.length === 0 && (
              <p className="px-3 py-4 text-sm text-ink-soft">
                {client.sumitCustomerId
                  ? "Nothing synced for them yet."
                  : "Not linked to SUMIT — they link themselves when a document is issued under this exact name, or on the next sync."}
              </p>
            )}
          </div>
        </div>
        )}
        </>
        )}

        {/*
          The same row every popup uses: the caption at the left where it
          costs no height, then Save in the bottom-right corner, with the
          spacer between them unconditional because the caption is not —
          an unstamped client would otherwise pull the buttons left.

          Archiving is the first button after the caption, as far from Save
          as the row allows: it is the one button here that changes what the
          page shows rather than what the client says.
        */}
        {/* Wrapping below the breakpoint, like the other two save rows:
            this one carries a caption, Archive and two buttons in about
            310px, and the caption now holds itself to one line rather than
            compressing — so without somewhere to wrap to, it would push
            the buttons off the edge instead. */}
        <div className="flex items-center gap-2 max-md:flex-wrap max-md:gap-y-2">
          {client && (
            <>
              <LastEdited at={client.updatedAt} by={client.updatedBy} />
              <button
                onClick={archive}
                disabled={busy}
                className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft transition hover:bg-black/[0.06] hover:text-ink disabled:opacity-60"
              >
                <Archive size={13} />
                Archive
              </button>
            </>
          )}
          {failed && (
            <span className="text-xs font-semibold text-red-700" role="alert">
              {failed}
            </span>
          )}
          <span className="flex-1 max-md:basis-full" />
          <button
            onClick={onClose}
            className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-ink max-md:flex-1 max-md:py-2.5 max-md:text-sm"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy || !draft.name.trim() || existing !== undefined}
            className={`press inline-flex min-w-[5rem] items-center whitespace-nowrap justify-center rounded-full bg-black px-4 py-1.5 text-xs font-semibold text-cream max-md:flex-1 max-md:py-2.5 max-md:text-sm ${
              busy ? "" : "disabled:opacity-60"
            }`}
          >
            {busy ? <JellyHop label="Saving the client" /> : client ? "Save" : "Add client"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

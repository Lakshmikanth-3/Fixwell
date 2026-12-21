/**
 * Reminders without a server: a calendar file for the fixing and the delivery
 * deadline, and browser notifications while a Fixwell tab is open.
 */
import { type Forward, Status } from "@fixwell/client";
import { useEffect } from "react";

const stamp = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

function event(uid: string, start: bigint, title: string, text: string, link: string) {
  return [
    "BEGIN:VEVENT",
    `UID:${uid}@fixwell`,
    `DTSTAMP:${stamp(BigInt(Math.floor(Date.now() / 1000)))}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(start + 900n)}`,
    `SUMMARY:${title}`,
    `DESCRIPTION:${text} ${link}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${title}`,
    "END:VALARM",
    "END:VEVENT",
  ];
}

/** An .ics file with the fixing and the delivery deadline, each with a 15-minute reminder. */
export function calendarFile(id: bigint, forward: Forward, link: string): string {
  const { fixing_time, deliver_by } = forward.terms;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Fixwell//Forwards//EN",
    ...event(`fix-${id}`, fixing_time, `Fixwell forward ${id}: fixing`, "The rate is fixed.", link),
    ...event(
      `deliver-${id}`,
      deliver_by,
      `Fixwell forward ${id}: delivery deadline`,
      "Deliver before this time, or the other side can close out.",
      link,
    ),
    "END:VCALENDAR",
  ].join("\r\n");
}

export const canNotify = () => "Notification" in window;
export const notifying = () => canNotify() && Notification.permission === "granted";

/** What a forward needs from its party right now, as a key and a message. */
function moment(id: bigint, f: Forward, now: number, delivered: boolean) {
  if (f.margin_call[0]) return [`call-${id}`, `Forward ${id}: margin call. Add margin in time.`];
  if (f.status === Status.Fixed && !delivered) {
    return [`fixed-${id}`, `Forward ${id}: the rate is fixed. Time to deliver.`];
  }
  if (f.status === Status.Active && now >= Number(f.terms.fixing_time)) {
    return [`fixing-${id}`, `Forward ${id}: the fixing time has come.`];
  }
  return undefined;
}

const SEEN = "fixwell.notified";

/** Notifies once per moment, for the forwards on screen, if the user allowed it. */
export function useAlerts(entries: { id: bigint; forward: Forward; delivered: boolean }[]) {
  const now = Math.floor(Date.now() / 1000);
  useEffect(() => {
    if (!notifying()) return;
    const seen = new Set<string>(JSON.parse(sessionStorage.getItem(SEEN) ?? "[]") as string[]);
    for (const { id, forward, delivered } of entries) {
      const m = moment(id, forward, now, delivered);
      if (!m || seen.has(m[0])) continue;
      seen.add(m[0]);
      new Notification("Fixwell", { body: m[1], icon: "/favicon.png" });
    }
    sessionStorage.setItem(SEEN, JSON.stringify([...seen]));
  });
}

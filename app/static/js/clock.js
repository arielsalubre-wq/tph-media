/* Always-on clock in the Present control area.

   Formatted with Intl in Asia/Manila (UTC+8, no daylight saving), so it reads
   Philippine time even when the church PC is set to another time zone. Runs
   locally — no network call is needed every second. GET /api/time exposes the
   same values to anything else that needs them. */

const PH_ZONE = "Asia/Manila";

const PH_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: PH_ZONE,
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

const PH_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: PH_ZONE,
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

function updatePHClock() {
  const now = new Date();
  const date = qs("#ph-date");
  const time = qs("#ph-time");
  if (date) date.textContent = PH_DATE.format(now);
  if (time) time.textContent = PH_TIME.format(now);
  const elapsed = qs("#ph-elapsed");
  if (elapsed) elapsed.textContent = formatElapsed(now.getTime() - serviceStart());
}

/* ---- service stopwatch ---------------------------------------------------
   Time since the service began, shown beside the clock. The start is kept in
   localStorage so a reload (or a window reopened mid-service) keeps counting;
   the ↺ button next to it starts it over. A start from another day is stale
   and counts as a fresh service. */
const SERVICE_CLOCK_KEY = "tph-service-start";
const SERVICE_MAX_MS = 24 * 60 * 60 * 1000; /* a service never runs a whole day */

function serviceStart() {
  const now = Date.now();
  let saved = 0;
  try {
    saved = Number(window.localStorage.getItem(SERVICE_CLOCK_KEY)) || 0;
  } catch (e) { /* private mode: the stopwatch still runs for this page */ }
  if (saved > 0 && saved <= now && now - saved < SERVICE_MAX_MS) return saved;
  try {
    window.localStorage.setItem(SERVICE_CLOCK_KEY, String(now));
  } catch (e) { /* not remembered */ }
  return now;
}

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

document.addEventListener("DOMContentLoaded", () => {
  const reset = qs("#ph-elapsed-reset");
  if (reset) {
    reset.addEventListener("click", () => {
      try {
        window.localStorage.setItem(SERVICE_CLOCK_KEY, String(Date.now()));
      } catch (e) { /* not remembered — the next tick still starts over */ }
      updatePHClock();
    });
  }
  updatePHClock();
  window.setInterval(updatePHClock, 1000);
});

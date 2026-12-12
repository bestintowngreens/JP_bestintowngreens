/**
 * Tiny Cloudflare Worker that calls JP's Best in Town backend on a schedule for two
 * jobs that both need to run more often than Vercel Hobby's once-a-day Cron
 * allows (see backend/README.md, "Vercel cron (fallback, not effective
 * today)" — that fallback also can't invoke a POST-only endpoint anyway,
 * since Vercel Cron always sends GET).
 *
 * 1. /api/orders/release-expired-reservations — releases stock held by
 *    abandoned checkouts. Runs every 5 minutes: a 15-minute stock hold
 *    needs frequent checks or a popular item can sit "sold out" for up to
 *    a day over an abandoned cart.
 * 2. /api/orders/sweep-stale-shipments — auto-confirms delivery (and so
 *    queues the seller payout) for any item that has sat SHIPPED for more
 *    than AUTO_CONFIRM_DELIVERY_DAYS with no customer confirmation and no
 *    courier webhook. This one only needs to run once a day: it is a
 *    days-scale safety net, not a promptness requirement like #1.
 *
 * Both crons land in the same `scheduled` handler; `event.cron` says which
 * schedule fired, so this file tells them apart instead of running both
 * jobs on every tick. Cloudflare Workers Cron Triggers support down to a
 * 1-minute minimum even on the free plan, and (per wrangler.toml) any
 * number of independent cron expressions in one Worker.
 *
 * The backend URL and secret are read from environment variables/secrets
 * (set via `wrangler secret put`), never hardcoded here.
 */

const JOBS = {
  RELEASE_EXPIRED_CRON: {
    path: "/api/orders/release-expired-reservations",
    label: "Release call",
  },
  SWEEP_STALE_CRON: {
    path: "/api/orders/sweep-stale-shipments",
    label: "Sweep call",
  },
};

// Which cron expression maps to which job — kept here (not duplicated into
// wrangler.toml comments) so there is exactly one place to update if either
// schedule ever changes.
const CRON_TO_JOB = {
  "*/5 * * * *": JOBS.RELEASE_EXPIRED_CRON, // every 5 minutes
  "0 3 * * *": JOBS.SWEEP_STALE_CRON, // once a day, 03:00 UTC
};

async function callJob(job, env) {
  const response = await fetch(`${env.BACKEND_URL}${job.path}`, {
    method: "POST",
    headers: {
      "X-Release-Secret": env.STOCK_RELEASE_SECRET,
    },
  });

  const body = await response.text();

  if (!response.ok) {
    // Cloudflare's dashboard (Workers > your worker > Logs) will show
    // this — check there if reservations or stale shipments ever seem
    // to be piling up.
    console.error(`${job.label} failed: ${response.status} ${body}`);
  } else {
    console.log(`${job.label} succeeded: ${body}`);
  }
}

export default {
  async scheduled(event, env, ctx) {
    const job = (event && CRON_TO_JOB[event.cron]) || JOBS.RELEASE_EXPIRED_CRON;
    await callJob(job, env);
  },

  // Manual trigger for testing. OFF unless the MANUAL_TRIGGER_TOKEN secret is
  // set (`wrangler secret put MANUAL_TRIGGER_TOKEN`) AND the request carries it
  // as `Authorization: Bearer <token>`. It used to be open to anyone who found
  // the Worker URL, and ?job=sweep could be fired at will.
  // ?job=sweep triggers the sweep instead of the default release job.
  async fetch(request, env, ctx) {
    const expected = env.MANUAL_TRIGGER_TOKEN;
    const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    const enc = new TextEncoder();
    const a = enc.encode(given);
    const b = enc.encode(expected || "");
    const ok = !!expected && a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
    if (!ok) return new Response("Not found", { status: 404 });

    const url = new URL(request.url);
    const job = url.searchParams.get("job") === "sweep" ? JOBS.SWEEP_STALE_CRON : JOBS.RELEASE_EXPIRED_CRON;
    await callJob(job, env);
    return new Response(`Triggered ${job.path} manually.`);
  },
};

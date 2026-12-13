/* Voltix Analytics — Google Ads figures, at POST /collect/ads.
 *
 * The dashboard cannot read Google Ads itself (the API wants a developer token
 * the studio does not have). Instead a Google Ads script runs inside Sr. Orra's
 * own advertising account every hour (tools/google-ads-script.js, pasted into
 * Google Ads → Tools → Bulk actions → Scripts) and posts each campaign's day:
 * cost, impressions, clicks, conversions (installs, for an App campaign), its
 * daily budget and status. They are written to va_ads_day, one row per day and
 * campaign, replaced each time the same day is sent again, because Google keeps
 * revising its recent days.
 *
 * The script may also send `actions`: each campaign's conversions by conversion action, with `from`
 * and `to`, the days its query covered. They go to va_ads_conv, and every day in that span is
 * replaced as a whole, so an action Google has since revised to nothing disappears too.
 *
 * The script may also send `campaigns`: every campaign in the account as it stands now (status,
 * Google's primary status, budget, target, start and end, countries, what it bids on, the app).
 * That list is complete, so it replaces va_ads_campaign as a whole; a send without it leaves the
 * table as it was. Added 12 December 2026, so the Today page shows which campaigns are on.
 * Each campaign may carry its run (13 December 2026): `run_from`, when it was last switched on, and
 * `run_to`, when that run was paused, from Google Ads' change history, so the Today page counts the
 * spend and the paid players of the current run and not of the last seven days. A campaign sent
 * without the `run_from` key keeps the run it had.
 *
 * The script proves itself with the secret VA_ADS_KEY, held by the Pages project
 * and by the script and nowhere else (never in this repository). Without the
 * secret set here, nothing is accepted.
 */

import { same } from "../_va/lib.js";

const MAX_ROWS = 500, MAX_ACTIONS = 2000, MAX_CAMPAIGNS = 200;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

const DAY0 = Date.UTC(2026, 0, 1);
function dayOf(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof iso === "string" ? iso : "");
  if (!m) return null;
  const d = Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - DAY0) / 86400000);
  return d >= 0 && d < 3650 ? d : null;
}
const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? n : null; };
const stamp = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v : null);
const word = (v) => (typeof v === "string" && /^[A-Z_]{1,40}$/.test(v) ? v : null);
const codes = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [])
  .map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)).slice(0, 250).join(",") || null;
const text = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) || null : null);

export async function onRequestPost({ request, env }) {
  if (!env.VA || !env.VA_ADS_KEY) return json({ error: "setup" }, 503);
  if (!same(request.headers.get("X-VA-Key") || "", env.VA_ADS_KEY)) return json({ error: "key" }, 401);

  const raw = await request.text();
  if (raw.length > 256 * 1024) return json({ error: "size" }, 400);
  let b;
  try { b = JSON.parse(raw); } catch (e) { return json({ error: "body" }, 400); }
  if (!b || b.v !== 1 || !Array.isArray(b.rows) || b.rows.length > MAX_ROWS) return json({ error: "body" }, 400);
  const acts = Array.isArray(b.actions) ? b.actions : null;
  if (acts && acts.length > MAX_ACTIONS) return json({ error: "body" }, 400);
  const camps = Array.isArray(b.campaigns) ? b.campaigns : null;
  if (camps && camps.length > MAX_CAMPAIGNS) return json({ error: "body" }, 400);

  const currency = /^[A-Z]{3}$/.test(b.currency || "") ? b.currency : null;
  const now = Date.now();
  const db = env.VA;
  const writes = [];
  let refused = 0;
  for (const r of b.rows) {
    const day = r && dayOf(r.date);
    const id = r && text(String(r.campaign_id || ""), 32);
    const cost = r && num(r.cost_micros, 1e13);
    if (day === null || !id || !/^\d+$/.test(id) || cost === null) { refused++; continue; }
    writes.push(db.prepare(
      `INSERT INTO va_ads_day (day, campaign_id, campaign, status, channel, currency, cost_micros, impressions, clicks,
                               conversions, budget_micros, updated)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
       ON CONFLICT (day, campaign_id) DO UPDATE SET campaign = excluded.campaign, status = excluded.status,
         channel = excluded.channel, currency = excluded.currency, cost_micros = excluded.cost_micros,
         impressions = excluded.impressions, clicks = excluded.clicks, conversions = excluded.conversions,
         budget_micros = excluded.budget_micros, updated = excluded.updated`
    ).bind(day, id, text(r.campaign, 120), text(r.status, 20), text(r.channel, 40), currency, Math.round(cost),
      Math.round(num(r.impressions, 1e12) || 0), Math.round(num(r.clicks, 1e12) || 0), num(r.conversions, 1e9) || 0,
      num(r.budget_micros, 1e13) === null ? null : Math.round(num(r.budget_micros, 1e13)), now));
  }
  const kept = writes.length;

  /* Conversions by action: the span the script's query covered is cleared and written again. */
  let actions = 0;
  if (acts) {
    const good = [];
    for (const a of acts) {
      const day = a && dayOf(a.date);
      const id = a && text(String(a.campaign_id || ""), 32);
      const action = a && text(a.action, 200);
      const conv = a && num(a.conversions || 0, 1e9), all = a && num(a.all_conversions || 0, 1e9);
      if (day === null || !id || !/^\d+$/.test(id) || !action || conv === null || all === null) { refused++; continue; }
      good.push([day, id, action, text(a.category, 40), conv, all]);
    }
    const days = good.map((g) => g[0]);
    const lo = dayOf(b.from) ?? (days.length ? Math.min(...days) : null);
    const hi = dayOf(b.to) ?? (days.length ? Math.max(...days) : null);
    if (lo !== null && hi !== null && lo <= hi) {
      writes.push(db.prepare("DELETE FROM va_ads_conv WHERE day BETWEEN ?1 AND ?2").bind(lo, hi));
      for (const [day, id, action, category, conv, all] of good) {
        if (day < lo || day > hi) { refused++; continue; }
        writes.push(db.prepare(
          `INSERT INTO va_ads_conv (day, campaign_id, action, category, conversions, all_conv, updated)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT (day, campaign_id, action) DO UPDATE SET category = excluded.category,
             conversions = conversions + excluded.conversions, all_conv = all_conv + excluded.all_conv,
             updated = excluded.updated`).bind(day, id, action, category, conv, all, now));
        actions++;
      }
    } else refused += good.length;
  }

  /* The campaigns as they stand: the list is complete, so the table is cleared and written again. */
  let campaigns = 0;
  if (camps) {
    const rowsC = [];
    const before = new Map((await db.prepare("SELECT campaign_id, run_from, run_to FROM va_ads_campaign").all()).results
      .map((r) => [r.campaign_id, r]));
    for (const k of camps) {
      const id = k && text(String(k.campaign_id || ""), 32);
      if (!id || !/^\d+$/.test(id)) { refused++; continue; }
      const micros = (v) => (num(v, 1e13) === null ? null : Math.round(num(v, 1e13)));
      rowsC.push(db.prepare(
        `INSERT INTO va_ads_campaign (campaign_id, campaign, status, primary_status, channel, bidding, target_micros,
                                      budget_micros, start_at, end_at, geo_type, countries, goal, app_id, currency, updated,
                                      run_from, run_to)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT (campaign_id) DO NOTHING`
      ).bind(id, text(k.campaign, 120), word(k.status), word(k.primary_status), word(k.channel), word(k.bidding),
        micros(k.target_micros), micros(k.budget_micros), stamp(k.start), stamp(k.end), word(k.geo_type),
        codes(k.countries), text(k.goal, 120), text(k.app_id, 120), currency, now,
        ...("run_from" in k ? [stamp(k.run_from), stamp(k.run_to)]
          : [(before.get(id) || {}).run_from || null, (before.get(id) || {}).run_to || null])));
    }
    writes.push(db.prepare("DELETE FROM va_ads_campaign"), ...rowsC);
    campaigns = rowsC.length;
    writes.push(db.prepare("INSERT INTO va_meta (k, v) VALUES ('ads_campaigns_last', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
      .bind(JSON.stringify({ at: now, n: campaigns, source: "Google Ads script" })));
  }

  writes.push(db.prepare("INSERT INTO va_meta (k, v) VALUES ('ads_last', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
    .bind(JSON.stringify({ at: now, rows: kept, actions, refused, customer: text(String(b.customer || ""), 20) })));
  try {
    await db.batch(writes);
  } catch (e) {
    return json({ error: "store" }, 503);
  }
  const out = { ok: true, kept };
  if (acts) out.actions = actions;
  if (camps) out.campaigns = campaigns;
  out.refused = refused;
  return json(out);
}

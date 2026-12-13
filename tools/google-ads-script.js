/* Voltix Analytics — the Google Ads script.
 *
 * Runs inside the studio's Google Ads account (Tools → Bulk actions → Scripts),
 * scheduled every hour. It reads each campaign's last fourteen days and today,
 * cost, impressions, clicks, conversions (installs, for an App campaign), daily
 * budget and status, and posts them to Voltix Analytics, which shows them on the
 * dashboard's Today page beside the players it counted (functions/collect/ads.js).
 * It also sends each campaign's conversions by conversion action, so the page can
 * show the Play downloads a campaign bids on beside the first opens Firebase matched
 * to an ad, which Google keeps as a secondary action. And, since 12 December 2026, every
 * campaign as it stands (on, paused, its budget, target, end date, countries and what it
 * bids on), so the Today page shows which campaigns are active even before they spend.
 * Since 13 December 2026 each campaign also carries its run, from the account's change history:
 * when it was last switched on and, if paused since, when; the Today page counts the spend and
 * the paid players of that run alone. If the history cannot be read, the runs are left out and
 * Voltix Analytics keeps the ones it had.
 *
 * It reads; it never changes a campaign. It sends nothing about any person.
 *
 * KEY is the secret VA_ADS_KEY set in the Cloudflare Pages project. This copy,
 * in a public repository, holds a placeholder: the copy pasted into Google Ads
 * holds the real key and is kept nowhere else.
 */
var KEY = "PASTE_THE_KEY_HERE";
var URL = "https://voltixstudios.pages.dev/collect/ads";
var DAYS = 14;

function main() {
  var account = AdsApp.currentAccount();
  var tz = account.getTimeZone();
  var to = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
  var from = Utilities.formatDate(new Date(Date.now() - DAYS * 86400000), tz, "yyyy-MM-dd");
  var rows = [];
  var it = AdsApp.search(
    "SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, " +
    "campaign_budget.amount_micros, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions " +
    "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "'");
  while (it.hasNext()) {
    var r = it.next();
    rows.push({
      date: r.segments.date,
      campaign_id: String(r.campaign.id),
      campaign: r.campaign.name,
      status: r.campaign.status,
      channel: r.campaign.advertisingChannelType,
      budget_micros: r.campaignBudget ? Number(r.campaignBudget.amountMicros) : null,
      cost_micros: Number(r.metrics.costMicros || 0),
      impressions: Number(r.metrics.impressions || 0),
      clicks: Number(r.metrics.clicks || 0),
      conversions: Number(r.metrics.conversions || 0),
    });
  }
  /* By conversion action. A failure here is logged and the campaign days are still sent. */
  var actions = null;
  try {
    actions = [];
    var at = AdsApp.search(
      "SELECT segments.date, campaign.id, segments.conversion_action_name, segments.conversion_action_category, " +
      "metrics.conversions, metrics.all_conversions " +
      "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "'");
    while (at.hasNext()) {
      var a = at.next();
      actions.push({
        date: a.segments.date,
        campaign_id: String(a.campaign.id),
        action: a.segments.conversionActionName,
        category: a.segments.conversionActionCategory,
        conversions: Number(a.metrics.conversions || 0),
        all_conversions: Number(a.metrics.allConversions || 0),
      });
    }
  } catch (e) {
    Logger.log("Conversions by action could not be read, the campaign days are sent without them: " + e);
    actions = null;
  }
  /* Every campaign as it stands. A failure here is logged and the rest is still sent. */
  var campaigns = null;
  try {
    campaigns = readCampaigns();
  } catch (e) {
    Logger.log("The campaign list could not be read, the figures are sent without it: " + e);
    campaigns = null;
  }
  var body = { v: 1, customer: account.getCustomerId(), currency: account.getCurrencyCode(), from: from, to: to, rows: rows };
  if (actions) body.actions = actions;
  if (campaigns) body.campaigns = campaigns;
  var res = UrlFetchApp.fetch(URL, {
    method: "post",
    contentType: "application/json",
    headers: { "X-VA-Key": KEY },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  Logger.log("Sent " + rows.length + " campaign days, " + (actions ? actions.length : "no") +
             " conversion counts by action and " + (campaigns ? campaigns.length : "no") + " campaigns (" + from + " to " + to + "): " +
             res.getResponseCode() + " " + res.getContentText());
  if (res.getResponseCode() !== 200) throw new Error("Voltix Analytics did not accept the figures: " + res.getResponseCode());
}

/* Every campaign that is not removed, with its settings, its countries as two-letter codes and the
   type of the conversion it bids on. */
function readCampaigns() {
  var out = [], byId = {};
  var it = AdsApp.search(
    "SELECT campaign.id, campaign.name, campaign.status, campaign.primary_status, campaign.advertising_channel_type, " +
    "campaign.bidding_strategy_type, campaign.target_cpa.target_cpa_micros, campaign_budget.amount_micros, " +
    "campaign.start_date_time, campaign.end_date_time, campaign.geo_target_type_setting.positive_geo_target_type, " +
    "campaign.app_campaign_setting.app_id, campaign.selective_optimization.conversion_actions " +
    "FROM campaign WHERE campaign.status != 'REMOVED'");
  while (it.hasNext()) {
    var r = it.next(), c = r.campaign;
    var k = {
      campaign_id: String(c.id), campaign: c.name, status: c.status, primary_status: c.primaryStatus,
      channel: c.advertisingChannelType, bidding: c.biddingStrategyType,
      target_micros: c.targetCpa && c.targetCpa.targetCpaMicros ? Number(c.targetCpa.targetCpaMicros) : null,
      budget_micros: r.campaignBudget ? Number(r.campaignBudget.amountMicros) : null,
      start: c.startDateTime || null, end: c.endDateTime || null,
      geo_type: c.geoTargetTypeSetting ? c.geoTargetTypeSetting.positiveGeoTargetType : null,
      app_id: c.appCampaignSetting ? c.appCampaignSetting.appId : null,
      goalActions: (c.selectiveOptimization && c.selectiveOptimization.conversionActions) || [],
      countries: [],
    };
    byId[k.campaign_id] = k;
    out.push(k);
  }
  /* Countries: the campaigns' location criteria, named by their two-letter code. */
  var geo = {}, crit = AdsApp.search(
    "SELECT campaign.id, campaign_criterion.location.geo_target_constant, campaign_criterion.negative " +
    "FROM campaign_criterion WHERE campaign_criterion.type = 'LOCATION' AND campaign.status != 'REMOVED'");
  var pairs = [];
  while (crit.hasNext()) {
    var x = crit.next();
    if (x.campaignCriterion.negative || !x.campaignCriterion.location) continue;
    pairs.push([String(x.campaign.id), x.campaignCriterion.location.geoTargetConstant]);
    geo[x.campaignCriterion.location.geoTargetConstant] = null;
  }
  var names = Object.keys(geo);
  if (names.length) {
    var g = AdsApp.search("SELECT geo_target_constant.resource_name, geo_target_constant.country_code " +
      "FROM geo_target_constant WHERE geo_target_constant.resource_name IN ('" + names.join("','") + "')");
    while (g.hasNext()) { var y = g.next().geoTargetConstant; geo[y.resourceName] = y.countryCode || null; }
  }
  pairs.forEach(function (p) { if (byId[p[0]] && geo[p[1]]) byId[p[0]].countries.push(geo[p[1]]); });
  /* Each campaign's run, from the change history (Google keeps 30 days of it). */
  try {
    var tz = AdsApp.currentAccount().getTimeZone(), runs = {};
    var since = Utilities.formatDate(new Date(Date.now() - 29 * 86400000), tz, "yyyy-MM-dd");
    var until = Utilities.formatDate(new Date(Date.now() + 86400000), tz, "yyyy-MM-dd");
    var ch = AdsApp.search(
      "SELECT change_event.change_date_time, change_event.changed_fields, change_event.new_resource, change_event.campaign " +
      "FROM change_event WHERE change_event.change_date_time >= '" + since + "' AND change_event.change_date_time <= '" + until + "' " +
      "AND change_event.change_resource_type = 'CAMPAIGN' ORDER BY change_event.change_date_time ASC LIMIT 10000");
    while (ch.hasNext()) {
      var e = ch.next().changeEvent, id = String(e.campaign || "").split("/").pop();
      var f = e.changedFields, fields = typeof f === "string" ? f.split(",") : (f && f.paths) || [];
      if (!byId[id] || fields.indexOf("status") < 0) continue;
      var st = e.newResource && e.newResource.campaign ? e.newResource.campaign.status : null;
      var when = String(e.changeDateTime || "").slice(0, 19);
      if (st === "ENABLED") runs[id] = { from: when, paused: null };
      else if (st === "PAUSED") (runs[id] = runs[id] || { from: null, paused: null }).paused = when;
    }
    out.forEach(function (k) {
      var r = runs[k.campaign_id] || {};
      k.run_from = r.from || null;
      k.run_to = k.status === "PAUSED" ? r.paused || null : null;
    });
  } catch (e) {
    Logger.log("The change history could not be read, the campaigns are sent without their runs: " + e);
  }
  /* What each campaign bids on: the type of its conversion action (FIREBASE_ANDROID_FIRST_OPEN). */
  var types = {}, ca = AdsApp.search("SELECT conversion_action.resource_name, conversion_action.type FROM conversion_action");
  while (ca.hasNext()) { var z = ca.next().conversionAction; types[z.resourceName] = z.type; }
  out.forEach(function (k) {
    k.goal = k.goalActions.map(function (a) { return types[a] || a; }).join(", ") || "the account's primary conversions";
    delete k.goalActions;
  });
  return out;
}

/* Voltix Analytics — the paid campaigns the Today page follows.
 *
 * Not a route. The dashboard cannot read Google Ads, so a campaign is written
 * here by hand when it starts and taken out when it is over: its games, its
 * countries (two-letter codes, as Cloudflare reports a player's country), its
 * first day and the day it is to be judged. A new player from one of its
 * countries since its first day is counted as the campaign's; every other new
 * player as organic. That is an approximation, and the page says so.
 *
 * Spend comes from Google Ads itself: a script in the advertising account posts
 * each campaign's day to /collect/ads every hour (va_ads_day).
 */
/* Empty since 12 December 2026: the Today page now lists every campaign live from Google Ads
   (va_ads_campaign, its "Google Ads" card), and each game's tile counts its paid players by the
   install referrer instead of by country. The list stays for a test that has to be followed by
   country, which the live card cannot do. The last entry, "Google Ads test" (Loom and Paper
   Squadron, 4 to 18 November 2026, D-057, D-066), is in this file's history. */
export const CAMPAIGNS = [];

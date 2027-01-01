/* Voltix Analytics — the games the collector accepts, and what each may say.
 *
 * The collector refuses any event or property not named here, so a new event
 * in a game is also a line in this file. That is deliberate: the list is the
 * taxonomy, and a name that is not on it would be a chart nobody defined.
 *
 * `licence` is the game's Play licence key — a public key, the same one built
 * into the app (Loom: PLAY_LICENCE_KEY in its repository). It is not a secret.
 * VA_LICENCE_<GAME> in the environment overrides it, which the tests use.
 * A game whose key does not exist yet has `licence: null`: its purchases are
 * stored, never verified, until the key is added here.
 *
 * Each game's list is its tracking plan, in the game's own repository:
 *   loom           ~/voltix_studios/Loom/ANALYTICS.md
 *   sombra         ~/voltix_studios/Sombra/docs/ANALYTICS.md (AshenRise)
 *   pocketfoundry  ~/voltix_studios/PocketFoundry/docs/ANALYTICS.md
 *   papersquadron  ~/voltix_studios/PaperSquadron/docs/ANALYTICS-VA.md
 *   coreward       ~/voltix_studios/CoreWard/docs/ANALYTICS-VA.md
 *   reefseek       ~/voltix_studios/ReefSeek/docs/ANALYTICS.md
 *   matsurilights  ~/voltix_studios/MatsuriLights/docs/ANALYTICS.md
 *   lostsocks      ~/voltix_studios/LostSocks/docs/ANALYTICS.md
 *   bigstomp       ~/voltix_studios/BigStomp/docs/ANALYTICS.md
 * The install source (utm_*) is not a user property here: it arrives once, in
 * the batch's `src`, and is kept on the install.
 */

const LOOM_EVENTS = [
  // The first-session trace and the one-tap question (company brief of 17 December 2026).
  "ftap", "ask_shown", "ask_answer",
  // sent since 16 September 2026, the same names GA4 receives
  "ad_privacy_opened", "app_hidden", "archive_opened", "coach_pointed", "coach_spoke",
  "consent_status", "day_opened", "demo_ended", "demo_shown", "extra_weave_taken",
  "help_opened", "hint_taken", "interstitial_shown", "intro_shown", "js_error",
  "loom_advice_shown", "loom_advice_taken", "loom_chosen", "milestone_shown",
  "offer_dismissed", "offer_shown", "op_previewed", "purchase_completed",
  "purchase_failed", "purchase_restored", "purchase_started", "puzzle_failed",
  "puzzle_solved", "puzzle_started", "quilt_opened", "quilt_shared", "rate_opened",
  "reminder_accepted", "reminder_declined", "reminder_offered", "reminder_opened",
  "reminder_permission_denied", "review_requested", "rewarded_ad_completed",
  "rewarded_ad_offered", "rewarded_ad_started", "session_length", "share_pressed",
  "site_opened", "solution_replayed", "stats_opened", "streak_at_churn", "weave_submitted",
  // added for VA (brief of 29 October 2026, "What the game must add")
  "app_open", "install_source", "first_session_step", "day_result", "purchase", "ad_paid",
  // the ladder, Live weave and the shop (Loom's GDD 19.2 and 12.5, 3 November 2026)
  "rung_started", "rung_solved", "rung_failed", "climb_ended", "live_weave_toggled",
  "shop_opened", "panel_closed",
  // the hint seen, help sold during play (Loom's GDD 11 and 12.2, 4 November 2026)
  "hint_button_shown", "hint_pressed", "hint_tip_shown", "live_trial_started",
  // a first day's more chances (Loom 1.2.2, 6 November 2026): an order woven twice
  // refused, the first touch, and a fresh rung-1 cloth after a lost one
  "weave_repeat", "first_touch", "rung_again",
  // the hand on a first cloth and the day's players at a climb's end (Loom's GDD 17.4
  // and 22.1, 7 November 2026)
  "hand_shown", "players_shown", "players_scope", "tour_shown", "tour_ended",
  // the level sheet (Loom's GDD 19.3, 9 November 2026)
  "level_sheet_shown", "level_sheet_closed",
  // the reminder's funnel and delivery (Loom's GDD 8.3 and 8.4, 16 November 2026): what
  // Android answered, and what the reminder did since the last open
  "reminder_permission", "reminder_report",
  // Loom 2.1 (8 December 2026): the weekly goal on the daily puzzle. The Quilt's quilt_opened and
  // quilt_shared and the day's players_shown are 1.x names above, sent again from 2.1.
  "weekly_goal",
];

// AshenRise (codename sombra): ~/voltix_studios/Sombra/docs/ANALYTICS.md §3
const SOMBRA_EVENTS = [
  // The first-session trace and the one-tap question (company brief of 17 December 2026).
  "ftap", "ask_shown", "ask_answer",
  // Sent since 10 November 2026 (the day's tasks) and refused until listed here (found 24 November 2026).
  "daily_task",
  // Rating, share and reminders (S-022 to S-025, 24 November 2026).
  "review_asked", "rate_opened", "feedback_opened", "share", "notify_asked", "notify_answer", "reminder_planned", "notif_open",
  // The weekly Shadow Hunt and the Redeemed codex (versionCode 16, 8 December 2026).
  "hunt_started", "hunt_won", "codex_page",
  // The choice of a power in the fight, and the stories watched or skipped (versionCode 27, S-053 and S-054).
  "power_pick", "story",
  "app_open", "app_hidden", "js_error", "consent_status", "save_issue", "settings_changed",
  "install_source", "tutorial_begin", "tutorial_step", "tutorial_complete", "first_session_step",
  "level_start", "level_end", "player_died", "boss_fight", "special_used",
  "hero_join", "hero_upgrade", "skill_upgrade", "skill_equipped", "item_found", "item_equipped",
  "item_enhanced", "forge_fused", "redeemed_upgrade", "commander_joined", "quest_complete",
  "daily_gift", "supply_crate", "world_reached", "career_complete",
  "earn_virtual_currency", "spend_virtual_currency",
  "shop_open", "offer_shown", "offer_dismissed", "chest_opened", "armoury_bought", "pass_claimed",
  "purchase_started", "purchase_pending", "purchase_failed", "purchase_completed", "purchase",
  "rewarded_ad_offered", "rewarded_ad_started", "rewarded_ad_completed", "interstitial_shown", "ad_paid",
];

const SOMBRA_PROPS = [
  "app_version", "version_code", "first_day", "days_played", "furthest_level", "heroes",
  "main_hero", "power", "payer", "pass_active", "no_ads", "blood_on", "language", "ads_consent",
  // days in a row with a game open (8 November 2026), for Retention's "streak at the last day"
  "streak",
];

// Pocket Foundry: ~/voltix_studios/PocketFoundry/docs/ANALYTICS.md, "The events"
const POCKETFOUNDRY_EVENTS = [
  // The first-session trace and the one-tap question (company brief of 17 December 2026).
  "ftap", "ask_shown", "ask_answer",
  "app_open", "app_hidden", "js_error", "consent_status", "save_issue", "install_source",
  "tutorial_begin", "first_session_step", "tutorial_complete",
  "level_start", "order_run", "level_end", "hint_used", "solution_used", "intro_seen",
  "repair", "building_upgrade", "level_running", "tier_seen", "connection_built",
  "workshop_collect", "decoration_bought", "store_upgrade",
  "daily_reward", "contract_paid", "contract_swapped", "season_stars", "tier_claimed",
  "earn_virtual_currency", "spend_virtual_currency",
  "shop_open", "offer_shown", "offer_dismissed", "purchase_started", "purchase_pending",
  "purchase_failed", "purchase",
  "rewarded_ad_offered", "rewarded_ad_started", "rewarded_ad_completed", "interstitial_shown", "ad_paid",
  // the reminders and Firebase's messages (PocketFoundry PF-019, 30 October 2026)
  "notify_asked", "notify_answer", "notif_open",
  // the Production chart after today's Daily Order (D-100, 8 December 2026): belts, players, smaller_pct
  "chart_shown",
  // a streak mended with no advert, while no rewarded video can be shown (PF-036 amended,
  // R-73, 16 November 2026); its one parameter, source, is an event parameter, not a property
  "streak_mended",
];

const POCKETFOUNDRY_PROPS = [
  "app_version", "version_code", "first_day", "days_played", "furthest_island", "orders_filled",
  "repairs", "season_tier", "pass_owner", "payer", "no_ads", "streak", "ads_consent", "notify_on",
];

// Paper Squadron (Unity): ~/voltix_studios/PaperSquadron/docs/ANALYTICS-VA.md. Every event
// the game sends Firebase, under its own names, except the advert, purchase and first-session
// funnels, which take Loom's names so the shared pages read them (the game's VoltixAnalytics.cs
// renames them on the way out), plus the VA-only app_open, app_hidden, ad_paid and, from the
// game's next release (written 5 November 2026), install_source.
const PAPERSQUADRON_EVENTS = [
  "app_open", "app_hidden", "screen_view", "consent_status", "ad_paid", "install_source",
  "rewarded_ad_offered", "rewarded_ad_started", "rewarded_ad_completed", "interstitial_offered",
  "interstitial_shown", "ad_dismissed", "ad_failed",
  "tutorial_begin", "first_session_step", "tutorial_complete", "tutorial_backstop", "tutorial_hint",
  "tutorial_nudge", "card_shown", "card_tapped", "card_dismissed", "flight_assist",
  "run_start", "mission_start", "mission_failed", "orders_announced", "run_saved", "run_end",
  "level_end", "boss_defeated", "world_cleared", "content_cleared", "fly_again", "loadout_launch",
  "health_pack", "survival_start", "survival_end", "badge_earned",
  "gear_bought", "gear_upgraded", "gear_evolved", "shop_short", "sale_activated",
  "earn_virtual_currency", "spend_virtual_currency", "economy_converted",
  "weekly_crate_shown", "weekly_crate_opened", "weekly_crate_doubled", "weekly_kit_used",
  "iap_ready", "iap_unavailable", "iap_fetch_failed", "iap_store_open", "iap_store_close", "iap_offer",
  "purchase_started", "purchase_completed", "purchase_failed", "iap_pending", "iap_cancelled",
  "iap_abandoned", "iap_buy_blocked", "iap_duplicate", "iap_entitlement", "iap_invalid_receipt",
  "iap_redelivered", "iap_restore", "iap_unknown_sku", "offer_shown", "offer_buy", "offer_closed",
  "notif_permission", "notif_toggled", "notif_scheduled", "notif_suppressed", "notif_opened",
  "notif_token", "push_received", "review_prompt", "pgs_signin", "rc_activated", "rc_fetch_fail",
  "cloud_save_adopt", "cloud_save_conflict", "cloud_save_fail", "cloud_save_push", "cloud_save_resolve",
  "cloud_save_restore", "cloud_save_restored_install", "stats_push_fail",
  "lb_fetch_fail", "lb_link_conflict", "lb_link_fail", "lb_link_ok", "lb_profile_fail", "lb_rank_fail",
  "lb_submit_fail", "lb_submit_ok",
  "account_delete_start", "account_delete_ok", "account_delete_fail", "account_delete_orphan", "va_forgotten",
];

const PAPERSQUADRON_PROPS = [
  "app_version", "run_counter", "best_wave", "worlds_cleared", "payer", "no_ads", "notif_on",
  "rc_variant", "days_played", "streak", "language", "ads_consent",
];

// CoreWard (Unity): ~/voltix_studios/CoreWard/docs/ANALYTICS-VA.md (registered 11 December 2026, before
// the first build that sends). Every event the game sends Firebase (Economy/IAnalytics.cs, Events), under
// its own names, except tutorial_step, sent as first_session_step, and iap_failed, sent as
// purchase_failed with its reason also as state; ad_impression is not sent, ad_paid carries it. Plus the
// VA-only rows the game's VoltixAnalytics.cs adds: app_open, app_hidden, install_source, level_start and
// level_end for an Expedition tier (success and left, as the other level games send them), the rewarded
// advert funnel and the session break as interstitial_shown, ad_paid, purchase_started, and the
// first-session steps (the tutorial's cards, the tutorial done, the first clears of tiers 1 to 5).
const COREWARD_EVENTS = [
  "app_open", "app_hidden", "install_source", "first_session_step", "level_start", "level_end",
  "ad_paid", "purchase_started", "purchase_failed",
  "rewarded_ad_started", "rewarded_ad_completed", "interstitial_shown",
  "tutorial_begin", "tutorial_complete", "post_score", "earn_virtual_currency", "spend_virtual_currency",
  "unlock_achievement", "purchase", "screen_view",
  "run_start", "run_end", "run_continue", "tier_cleared", "assist_granted", "mastery_up", "run_abandon",
  "life_spent", "upgrade_bought", "drone_bought", "boost_bought", "contract_claimed", "ad_shown",
  "iap_invalid_receipt", "review_prompt",
  "notification_scheduled", "notification_opened", "notification_permission",
];

// Firebase's set (Props in Economy/IAnalytics.cs) plus, VA-only, streak and payer (day_streak and
// is_payer under the names the nightly summary reads), no_ads, app_version, version_code and language.
const COREWARD_PROPS = [
  "highest_tier", "drone_equipped", "total_runs", "is_payer", "ads_consent", "days_played",
  "day_streak", "best_day_streak", "streak", "payer", "no_ads", "app_version", "version_code", "language",
];

// Reef & Seek: ~/voltix_studios/ReefSeek/docs/ANALYTICS.md, "Events" (registered 14 November 2026).
// level_end carries success and left as AshenRise's does, so wins, losses and reefs left count the same way.
const REEFSEEK_EVENTS = [
  // The first-session trace and the one-tap question (company brief of 17 December 2026).
  "ftap", "ask_shown", "ask_answer",
  // In-app review and feedback rows (RS-036, 24 November 2026).
  "review_asked", "rate_opened", "feedback_opened",
  "app_open", "app_hidden", "js_error", "consent_status", "install_source",
  "lesson_start", "lesson_done", "lesson_skip", "level_start", "level_end", "daily_done",
  "hint", "continue", "upgrade", "sea", "aquarium", "aquarium_open", "aquarium_play", "friend",
  "earn", "spend", "share", "setting", "style", "profile", "reset",
  "styles_open", "shop_open", "album_open", "league_open", "past_open", "league_level",
  "offer_shown", "offer_dismissed", "purchase_started", "purchase", "purchase_failed",
  "rewarded_ad_started", "rewarded_ad_completed", "interstitial_shown", "ad_paid",
  // the first day's steps and the reminders (ReefSeek RS-030, 17 November 2026)
  "first_session_step", "notify_asked", "notify_answer", "reminder_planned", "notif_open",
  // a reef or the lesson left in the background, and Daily tapped before reef 2 (ReefSeek RS-043, 17 December 2026)
  "level_hidden", "daily_locked",
];

const REEFSEEK_PROPS = [
  "app_version", "version_code", "days_played", "depth", "best", "streak", "freezes", "lang",
  "learnt", "pearls", "no_ads", "compete",
];

const LOOM_PROPS = [
  "app_version", "version_code", "first_day", "payer", "days_played", "streak",
  "best_streak", "reminder_on", "preferred_loom", "ads_consent", "best_level", "live_weave",
  // whether the phone lets a reminder through: on, ask, again, blocked (16 November 2026)
  "notify",
];

// Matsuri Lights: ~/voltix_studios/MatsuriLights/docs/ANALYTICS.md, "Events" (added 14 November
// 2026). The analytics module's own events (app_open, app_hidden, js_error, install_source) and every
// A.ev() call in the game's index.html.
const MATSURILIGHTS_EVENTS = [
  // The first-session trace and the one-tap question (company brief of 17 December 2026).
  "ftap", "ask_shown", "ask_answer",
  // Each lesson step reached, so the lesson's own losses show (ML-049, 17 December 2026).
  "lesson_step",
  "app_open", "app_hidden", "js_error", "install_source", "consent_status", "first_session_step",
  "lesson_start", "lesson_skip", "lesson_done",
  "level_start", "level_end", "daily_done", "hint", "share", "setting", "reset",
  // A piece of the village built (ML-060) and a neighbour who came to live in it (ML-062), versionCode 15.
  "village_build", "village_guest",
  "earn", "spend", "festival_done", "past_open",
  "league_open", "league_level", "profile",
  "shop_open", "styles_open", "style", "style_set",
  "offer_shown", "offer_dismissed", "purchase_started", "purchase", "purchase_failed",
  "rewarded_ad_started", "rewarded_ad_completed", "interstitial_shown", "ad_paid",
  // reminders, the rating card and feedback (Matsuri Lights ML-037, ML-038, 17 November 2026)
  "notify_asked", "notify_answer", "notif_open", "reminder_planned",
  "review_asked", "rate_opened", "feedback_opened",
];

const MATSURILIGHTS_PROPS = [
  "app_version", "version_code", "days_played", "levels_lit", "streak", "freezes", "lang",
  "learnt", "coins", "no_ads", "compete", "reminders",
];

// Lost Socks: ~/voltix_studios/LostSocks/docs/ANALYTICS.md, "Events" (registered 17 November 2026).
// level_end carries success and left as the other level games' do; rewarded adverts, offers, purchases
// and reminders use the shared names the dashboard's Money and Engagement pages read.
const LOSTSOCKS_EVENTS = [
  // The share card (LS-017, 24 November 2026).
  "share",
  "app_open", "first_open", "app_hidden", "js_error", "install_source", "consent_status", "first_session_step",
  "level_start", "level_end", "earn", "spend", "booster_used", "continue_used",
  "gift_shown", "gift_claimed", "basket_opened", "shop_open", "setting",
  "offer_shown", "offer_dismissed", "purchase_started", "purchase", "purchase_failed",
  "rewarded_ad_started", "rewarded_ad_completed", "rewarded_ad_stopped", "interstitial_shown", "ad_paid",
  "notify_asked", "notify_answer", "notif_open", "review_asked", "rate_opened",
];

const LOSTSOCKS_PROPS = [
  "app_version", "version_code", "days_played", "level", "buttons", "no_ads", "payer", "lang", "reminders",
];

// Big Stomp: ~/voltix_studios/BigStomp/docs/ANALYTICS.md and every A.ev() call in the game's index.html,
// with the analytics module's own events (app_open, first_open, app_hidden, js_error, install_source).
// Registered 25 November 2026, before its first build reaches anyone. level_end carries success and left
// as Reef & Seek's does, so districts won and retreats count the same way.
const BS_EVENTS = [
  "app_open", "first_open", "app_hidden", "js_error", "install_source", "consent_status",
  "first_session_step", "lesson_start", "lesson_skip", "lesson_done", "level_start", "level_end",
  "earn", "spend", "setting", "share", "reset",
  "shop_open", "offer_shown", "offer_dismissed", "purchase_started", "purchase", "purchase_failed",
  "rewarded_ad_started", "rewarded_ad_completed", "ad_paid",
  "notify_asked", "notify_answer", "notif_open", "reminder_planned",
  "review_asked", "rate_opened", "feedback_opened",
  // the game's own events (his GDD's table)
  "district_start", "boss_result", "retreat", "upgrade_buy", "level_up", "mutation_pick",
  "offline_return", "login_claim",
  // the Daily Chest (docs/ANALYTICS.md); registered ahead of the page sending it
  "daily_done",
];

// The user properties the page's userProps() sends, and the module's own three.
const BS_PROPS = [
  "app_version", "version_code", "days_played", "max_district", "level", "rewarded_total", "gems",
  "species", "learnt", "no_ads", "reminders", "lang",
];

export const GAMES = {
  loom: {
    pkg: "com.voltixstudios.loom",
    events: new Set(LOOM_EVENTS),
    props: new Set(LOOM_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtpCam7HAnh/uwttyaIStWPdyHI3jB+lVtXm6kUZwvJdE3oRKpBGxevn6dK2tolZ35FtxNmRukT24qQk1JrPZCGrMW2iZBCOANhXvzg2qgmuZ+gQ73MZf3aqDQzkFK0MutolUzFsdVY9HUt2pjnzf55EFrWm+qiPEE5iXb/iG/u3h1bwyq9malrN41bpQuafcPuLsFMk/UBJ6gSw06hOItzXqYAPVtNEbNEKk9NxJNL9Zggyev7DE+MUbvINHZqe4R+abQvE1FOQgFWg1MaP7+JBBHnMsytCGcScQHkgK55QjfBxJnCIVZ5WNArgblZ3g5mNFcNsIxXVLk0aiCbNKQwIDAQAB",
  },
  // The licence keys of AshenRise and Pocket Foundry are each repository's PLAY_LICENCE_KEY,
  // the same key its Android build compiles into Receipt.java (added 8 November 2026).
  sombra: {
    pkg: "com.voltixstudios.ashenrise",
    events: new Set(SOMBRA_EVENTS),
    props: new Set(SOMBRA_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvDXkpZQQdv70k8+8M3R9OF/ADy4bX9IMaqDVVQOG7Ji1NcQ80/yEP7l8RrWEApJ6XBgqXoy3vYhUQ/4t5k/VS8HRaZxS59Y/hWwPM8i53wA1lu/4QqCdFOrM/H2IWMSH5tHJscps9iYHXQ1mQ4ZHCfG9OkZP+NPxd5Goo3KNeEU3aOROS2PwOqKENnfMYzt0U0w7+Fmc1nk+AJc2Sm7ZcmuD3mRXFqDgf95JulgmvNKws/O8CahItP+9URvi9F3aIIIbfgDLnaTMO4F0ZSBTYk440gSJ2b84H2KDmcW626r7LKmqBPd0fw/w20qmkMHWKvca6tX4zbasTiIPvhQhLQIDAQAB",
  },
  pocketfoundry: {
    pkg: "com.voltixstudios.pocketfoundry",
    events: new Set(POCKETFOUNDRY_EVENTS),
    props: new Set(POCKETFOUNDRY_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3Ll/GAinqI+fxaXFadDMwO2b0X9YQs6C7sRv9edVcryIDpDbiNPkF2OoKH7EfYUuDtNk4mINDJtaFGmbzj8HZgEz9ksEh+eOBw9DvnDA85ygCWFUNWS3ItWKQqKgZaG4+AHLEosyBKXo4YEWfxUL2MrhtvhQMFfzNb6rMgE0SSG7F6DmzTQpvzm9zfU9EWY4TDOpVZJMn7ta6ipqQz0mTxGG1LLRGNm85GeLz2Bg0jxKKKpp3jgeni/rS1mHgCKabNXAG200VMD2OpNjX9iOJJS8eLhils+62lPDL15sX5bVe0DMC9MYk1/qLQQfVC348N24OKmpY8fhnaDrAeXYxQIDAQAB",
  },
  // The licence key is the one built into the game (IapService.LicenseKeyBase64).
  papersquadron: {
    pkg: "com.voltixstudios.papersquadron",
    events: new Set(PAPERSQUADRON_EVENTS),
    props: new Set(PAPERSQUADRON_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAj6YF8xiiydrfoOCqZEl9NnptX1M6XyzaLejFth4p85hm7hsoPnbl+4KUmwGDJp3hVaC0v56WhlKrDZsT9EgBurZfhqxQ+8HCj6fR5VrO6SHwp75eXN5u+qMGYCyGz45j7b0aqrhVqOntQWFz80/TdeaYi3IqsUeoOVwZRz0pMK7nKJjZ+1egAcrlht/Cj43jVm0DZik/NXIYiok8jZwWD0gEOE2LqUk2lJmgIcgCZKanYVdRxBaznEk0TwNgtv3us2sfdZ6WR4VAKFd8dis7s2DfsqQ3ND/eYOHbwVzy2pbGMkS9kwSYTjeKIObxriJQg+YVSuPjJvCx4Zp3suo8FQIDAQAB",
  },
  // The licence key is the one built into the game (Economy/PlayLicence.cs, PlayLicence.KeyBase64).
  coreward: {
    pkg: "com.voltixstudios.coreward",
    events: new Set(COREWARD_EVENTS),
    props: new Set(COREWARD_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4zJhTtX+GVRpoEXzwHV/qfSso/vOd9ILyFYcCEg7uEsr90+2oZcuUjzHBXs3ubhahJkm9bBGmP+LsHVgu0yCf0cPs7PG7DzXrhDjzJEU9BgpQOu9UoQ779kLKwxZG81PrlXePBFMbAlDhukofDGzKpNa5+69EulhFDVZUuAgY9tn7TkvgN152VKy1pOgC+IYd8QuNBIzt7DPh7qywvMhbMXDkdO5sAfDY2RmK+RBSiZwk93ZjRcHoh6dQLAqchUYq5iIi3pjFBtYVAfhfx/UpOsr3xTe3Qlphpc1pUq4usME/vhxsrQr8LHHfQRHxh1jxygfnTVilcQz994AdAPmfQIDAQAB",
  },
  // The licence key is ReefSeek's PLAY_LICENCE_KEY, the one its Android build compiles in (added 18 November 2026).
  reefseek: {
    pkg: "com.voltixstudios.reefseek",
    events: new Set(REEFSEEK_EVENTS),
    props: new Set(REEFSEEK_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1GRoSCltuSyHPLETcWXTsPznJx19Y+WAMa/VkUqi2dxJiiBFKbyZfGJmdHreD8x2TgXHUUFOA9dinsqsf5BTBy71BJEwTrar9btQa4FT+4uu460BhmUUnd+Sq2cR2SJzXrGAAkn0r7gG3wOsheQ3MkXaXR3cMd7F8vXt8ulTpmHQPBguaiClz91FdsdX1RQ1YizhDL9yByc5rBd7YZzkkthhzaRwywKtp27wLu+cgNx60Cd1ZKURyn+3GldHnb0MVY735aYFS3uDF1y/2WBECuJsekzPmh1VtAB/3qJUQYAbMQYUOzVhwiZ/DJrsk0kn92Hu3CKMVQDizXpsCF3koQIDAQAB",
  },
  // The licence key is MatsuriLights' PLAY_LICENCE_KEY, the one its Android build compiles in (added 24 November 2026).
  matsurilights: {
    pkg: "com.voltixstudios.matsurilights",
    events: new Set(MATSURILIGHTS_EVENTS),
    props: new Set(MATSURILIGHTS_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqL5zeYzr7dc0Fc8pYub3qhZ9a9tHVZcgps3ssICFJfBOlcGMaNy8mvdqbT5OoOZ2I1WyMdWB5FUCzuayWw9ZlRId5pHeSksWrhDkKCVRt3aZQo5h6JEsaWb1SwG16g1EdXja01WfSsS0+EzNM+MneibyRxiaupL2dXpLQFvikLjAYtec7lEsgqJCG7ZoPFVmSINx+wo8vgpMTF2IFB33FwJOXKWN4pvUhTmgtcuIsaanrG18j6PRdU46FdloXZYQUqawNyj6Vn9/mos5RIHQpwZ7r9RMULni93kZXoGT8/fnpM4JSGk2Gf3JjHLIpgO8XZNIpv1qR/WkILl8kByBPQIDAQAB",
  },
  // The licence key is LostSocks' PLAY_LICENCE_KEY, the one its Android build compiles in (added 19 November 2026).
  lostsocks: {
    pkg: "com.voltixstudios.lostsocks",
    events: new Set(LOSTSOCKS_EVENTS),
    props: new Set(LOSTSOCKS_PROPS),
    licence:
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArXDsjSSA6E9Z6TknD5D4Jl+JipZ5L42kkQpyzR5ZYfEqZVva234VaViIX0mGXB82bL1/9YHZHUYE9JQHP5OI4NQ1UN/5knMEdPHT/CSuc2HU5IH3qAwlbImyp3fTNoJ6AJ4keFT5EhuMlTB78+SqvtYAw+OTFhoIcS9bws4Uli3AFavHmt4RevOpxDjlWk5ncyKK5AaYsBTDU9QdS34YBTb9cEYfzfmibmv2p0PuNPogVCoqjUk89Pqu7080R7lXV63LOagVVJM/sBGal3mGJPcNxTD+dXVg/xYhwCF9+MWCFMpWSIaphSOBNMInoddBYgioruNfrEpfHfqujtMkmwIDAQAB",
  },
  // Big Stomp has no Play licence key yet (no PLAY_LICENCE_KEY in its repository): its purchases are
  // stored, never verified, until the key is added here. The package is proposed (BS), not yet in Play Console.
  bigstomp: {
    pkg: "com.voltixstudios.bigstomp",
    events: new Set(BS_EVENTS),
    props: new Set(BS_PROPS),
    licence: null,
  },
};

/* The games Voltix Analytics shows: the titles live in production, in the dashboard's order.
 * Sr. Orra, 11 December 2026: "VA should not show Big Stomp neither Lost Socks, only production
 * games". The collector still accepts every game in GAMES, so a title in development or closed
 * testing keeps its data; the pages and the API answer only for these. A title joins this list
 * the day it joins workers/va-nightly/production.json, and functions/va/test.sh fails while the
 * two disagree. */
export const SHOWN = ["loom", "sombra", "pocketfoundry", "papersquadron", "coreward", "reefseek", "matsurilights"];

/* Voltix Analytics — the dashboard page (D-072, phase 4).
 *
 * Fetches one JSON answer per page from /va/api/<page> and draws it with
 * plain elements and inline SVG: no library and no other site's script, as
 * the page's Content-Security-Policy requires. Every string that came from a
 * player (a phone model, a campaign) is written with textContent, never as
 * HTML. Nothing is kept but the chosen game, range, builds and My phones, in this
 * browser's own storage.
 */
(function () {
  "use strict";
  const DAY0 = Date.UTC(2026, 0, 1);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const LOOMS = { e: "Easy", n: "Normal", h: "Hard", "": "Before the looms", j: "The journey (2.0)" };
  /* Loom's ladder (GDD 19.2): a rung's day result names it "r1", "r2", ... */
  const RUNGS = ["", "Cotton", "Linen", "Wool", "Velvet", "Silk", "Satin", "Silver", "Gold", "Diamond"];
  const rungName = (lv) => "Level " + lv + (RUNGS[lv] ? " · " + RUNGS[lv] : "");
  const tierName = (l) => LOOMS[l] || (/^r\d+$/.test(l) ? "Ladder, " + rungName(+l.slice(1)) : l);
  const TITLES = { today: "Today", overview: "Overview", acquisition: "Acquisition", retention: "Retention", engagement: "Engagement",
                   progress: "Player progress", money: "Money", health: "Health" };
  const SUBS = { today: "Every game, live: the day runs from 01:00 Spanish time", overview: "The game at a glance", acquisition: "Who arrives, from where, and whether they start",
                 retention: "Do they come back, and who does", engagement: "How much they play, when, and what they use",
                 progress: "How far they get", money: "Offers, purchases Google signed, and adverts",
                 health: "Errors, late data, the collector and the nightly run" };
  const NS = "http://www.w3.org/2000/svg";
  const NAMES = { loom: "Loom", sombra: "AshenRise", pocketfoundry: "Pocket Foundry", papersquadron: "Paper Squadron",
                  matsurilights: "Matsuri Lights", reefseek: "Reef & Seek", lostsocks: "Lost Socks",
                  coreward: "CoreWard" };

  /* ---------- small helpers ---------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v === null || v === undefined) continue;
      if (k === "class") el.className = v;
      else if (k === "style") for (const s in v) { if (s.startsWith("--")) el.style.setProperty(s, v[s]); else el.style[s] = v[s]; }
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false)
      el.appendChild(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const store = { get(k, d) { try { return localStorage.getItem("va." + k) || d; } catch (e) { return d; } },
                  set(k, v) { try { localStorage.setItem("va." + k, v); } catch (e) {} } };
  /* The figures of each view (page, game, range, builds), saved on this phone or browser so
     that opening the dashboard reads nothing from the database. Cleared on Sign out. When the
     browser's storage is full, the older half is dropped. */
  const views = {
    P: "va.v:",
    get(k) { try { const s = localStorage.getItem(this.P + k); return s ? JSON.parse(s) : null; } catch (e) { return null; } },
    set(k, d, at) {
      const v = JSON.stringify({ at, d });
      for (let i = 0; i < 4; i++) {
        try { localStorage.setItem(this.P + k, v); return; } catch (e) { if (!this.drop(false)) return; }
      }
    },
    keys() { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(this.P)) out.push(k); } } catch (e) {} return out; },
    drop(all) {
      const ks = this.keys().map((k) => { let at = 0; try { at = JSON.parse(localStorage.getItem(k)).at || 0; } catch (e) {} return [at, k]; });
      if (!ks.length) return false;
      ks.sort((a, b) => a[0] - b[0]);
      ks.slice(0, all ? ks.length : Math.ceil(ks.length / 2)).forEach(([, k]) => { try { localStorage.removeItem(k); } catch (e) {} });
      return true;
    },
  };
  const dayLabel = (d) => { const t = new Date(DAY0 + d * 86400000); return t.getUTCDate() + " " + MONTHS[t.getUTCMonth()]; };
  const int = (n) => (n === null || n === undefined ? "–" : Math.round(n).toLocaleString("en-GB"));
  /* Shares are shown as counts, "27/176", never as percentages (Sr. Orra, 30 October
     2026): with small numbers a percentage hides how few people it is. Bars and
     colours still scale by the proportion. */
  const share = (r, n) => (!n ? "–" : int(r || 0) + "/" + int(n));
  const money = (micros) => (micros ? (micros / 1e6).toFixed(2) + " €" : "0 €");
  const dur = (s) => { if (s === null || s === undefined) return "–"; s = Math.round(s);
    return s < 60 ? s + " s" : Math.floor(s / 60) + " m " + String(s % 60).padStart(2, "0") + " s"; };
  const sumBy = (rows, f) => rows.reduce((a, r) => a + (f(r) || 0), 0);
  const pick = (rows, name, value) => rows.filter((r) => r.name === name && (value === undefined || r.value === value));
  const card = (title, ...kids) => h("section", { class: "card" }, title ? h("h2", { text: title }) : null, ...kids);
  const empty = (t) => h("p", { class: "empty", text: t || "Nothing yet for this game, range and builds." });

  function tiles(list) {
    return h("div", { class: "tiles" }, list.map((t) =>
      h("div", { class: "tile" }, h("div", { class: "l", text: t[0] }), h("div", { class: "v", text: t[1] }), h("div", { class: "n", text: t[2] || "" }))));
  }
  /* Tapping a chart shows its numbers (Sr. Orra, 14 November 2026): a phone has no hover, so a
     title alone never shows. The numbers appear in a line above the chart, where the finger does
     not cover them; tapping the same thing again clears it. */
  function readout(hint) { return h("p", { class: "readout", text: hint, "data-hint": hint, "aria-live": "polite" }); }
  function pickOne(box, el, line, text) {
    const again = el && el.classList.contains("sel");
    box.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel"));
    box.classList.toggle("picked", !again && !!el);
    if (again || !el) { line.textContent = line.dataset.hint; line.classList.remove("on"); return false; }
    el.classList.add("sel"); line.textContent = text; line.classList.add("on");
    return true;
  }
  /* Stacked vertical bars: rows of { label, parts: [value...], tip }, colours by part. A tap
     anywhere in a column's width picks it, so that ninety thin days can still be hit. */
  function bars(rows, colours, height) {
    const max = Math.max(1, ...rows.map((r) => r.parts.reduce((a, b) => a + b, 0)));
    const box = h("div", { class: "bars tap", role: "img", "aria-label": "bar chart", style: { height: (height || 180) + "px" } });
    for (const r of rows) {
      const col = h("div", { title: r.tip || "" });
      r.parts.slice().reverse().forEach((v, i) => {
        const ci = r.parts.length - 1 - i;
        col.appendChild(h("div", { style: { height: (v / max * ((height || 180) - 4)) + "px", background: colours[ci] } }));
      });
      box.appendChild(col);
    }
    const line = readout("Tap a bar to see its numbers.");
    box.addEventListener("click", (e) => {
      if (!rows.length) return;
      const rect = box.getBoundingClientRect();
      const i = Math.max(0, Math.min(rows.length - 1, Math.floor((e.clientX - rect.left) / rect.width * rows.length)));
      pickOne(box, box.children[i], line, rows[i].tip || "");
    });
    return h("div", null, line, box);
  }
  function axis(labels) { return h("div", { class: "axis" }, labels.map((l) => h("span", { text: l }))); }
  function legend(items) { return h("div", { class: "legend" }, items.map(([c, t]) => h("span", { style: { "--c": c }, text: t }))); }
  /* Horizontal bars: rows of { label, n }, as a share of `total` (or of the largest). */
  function hbars(rows, total, fmt) {
    if (!rows.length) return empty();
    const top = total || Math.max(1, ...rows.map((r) => r.n));
    /* A tap on a row lights it and unfolds a long label that was cut short. */
    const list = h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } }, rows.map((r) =>
      h("div", { class: "hrow tap" }, h("span", { class: "lbl", text: String(r.label), title: String(r.label) }),
        h("div", { class: "track" }, h("div", { style: { width: Math.min(100, (100 * r.n) / top) + "%" } })),
        h("span", { class: "num", text: fmt ? fmt(r) : (total ? share(r.n, total) : int(r.n)) }))));
    list.addEventListener("click", (e) => { const row = e.target.closest(".hrow"); if (row) row.classList.toggle("sel"); });
    return list;
  }
  function series(from, to, f) { const out = []; for (let d = from; d <= to; d++) out.push(f(d)); return out; }
  function dayAxis(from, to) { const n = to - from; return axis([0, 0.25, 0.5, 0.75, 1].map((p) => dayLabel(from + Math.round(n * p)))); }
  function chip(kind, text) { return h("span", { class: "chip " + kind, text }); }
  /* A table: the first column left-aligned. A cell is text, or an element made with h("td"). */
  function table(headers, rows) {
    const head = h("tr", null, headers.map((t, i) => h("th", { class: i ? null : "left", text: t })));
    const body = rows.map((cells) => h("tr", null, cells.map((c, i) =>
      (c && typeof c === "object") ? c : h("td", { class: i ? null : "left", text: c === null || c === undefined ? "–" : String(c) }))));
    return h("div", { class: "scroll" }, h("table", null, h("thead", null, head), h("tbody", null, body)));
  }

  /* ---------- each game's own words ----------
     The figures are always the chosen game's (every query filters on it); what differs between games is
     which events mean what. A game with no profile here shows its first-day steps as it sends them and
     the generic cards, never another game's. */
  const PROFILES = {
    loom: {
      steps: [["intro", "Saw the first-day card"], ["demo_done", "Watched the demonstration"], ["loom_chosen", "Chose a loom"],
              ["first_weave", "First weave"], ["first_result", "First result"], ["reminder_offered", "Offered the reminder"]],
      headline: ["first_result", "Got a first result"], second: ["loom_chosen", "Chose a first loom"],
      opens: ["launcher", "reminder", "link"],
      first: "First result",
      /* From 1.5.3 (Loom's ANALYTICS.md): Loom's button on Android 13+ (kind ask), Android's answer
         (reminder_permission by result), the switch-on where no permission is needed (kind on). */
      reminder: [["Button seen (Android 13+)", "reminder_offered:ask"], ["Button tapped", "reminder_accepted:ask"],
                 ["Android allowed", "reminder_permission:granted"], ["Android refused", "reminder_permission:denied"],
                 ["Android dismissed", "reminder_permission:dismissed"], ["Switched on at the solve (Android 12-)", "reminder_offered:on"],
                 ["Turned off on the box", "reminder_declined"], ["Opened the game", "reminder_opened"],
                 ["Offered, up to 1.5.2", "reminder_offered"], ["Refused by Android, up to 1.5.2", "reminder_permission_denied"]],
      use: [["Shop (2.0)", "shop_opened"], ["Hint or cut (2.0)", "hint_taken"], ["Other booster (2.0)", "extra_weave_taken"],
            ["Statistics", "stats_opened"], ["Quilt", "quilt_opened"], ["Archive", "archive_opened"], ["Replayed solution", "solution_replayed"],
            ["Help", "help_opened"], ["Shared a result", "share_pressed"]],
    },
    pocketfoundry: {
      steps: [["start", "Pressed Start"], ["first_belt", "Laid a first belt"], ["first_run", "Ran the factory"], ["first_failure", "First failed run"],
              ["first_fill", "Filled a first order"], ["first_island", "Opened an island"], ["first_repair", "Repaired a first place"]],
      headline: ["first_fill", "Filled a first order"], second: ["first_repair", "Repaired a first place"],
      opens: ["launcher", "notification"],
      first: "Filled an order, day 1",
      reminder: [["Asked, in the game's words", "notify_asked"], ["Said yes", "notify_answer:on"], ["Not now", "notify_answer:not_now"],
                 ["Refused by Android", "notify_answer:denied"], ["Blocked in settings", "notify_answer:blocked"], ["Opened by a notification", "notif_open"]],
      use: [["Collected a workshop", "workshop_collect"], ["Daily reward", "daily_reward"], ["Used a hint", "hint_used"], ["Bought a solution", "solution_used"],
            ["Placed a decoration", "decoration_bought"], ["Upgraded a building", "building_upgrade"], ["Paid a contract", "contract_paid"],
            ["Claimed a season reward", "tier_claimed"], ["Opened the shop", "shop_open"]],
    },
    /* Paper Squadron: the coached first flight's steps (FlightCoach), its reminders and its hangar.
       PaperSquadron/docs/ANALYTICS-VA.md. */
    papersquadron: {
      steps: [["turn", "Turned"], ["climb", "Climbed"], ["speed", "Throttled up"], ["fire", "Fired"], ["boost", "Boosted"],
              ["orders", "Read the orders"], ["complete", "Finished the coached flight"]],
      headline: ["complete", "Finished the coached flight"], second: ["fire", "Fired a first shot"],
      opens: ["launcher", "resume"],
      first: "Won a world, day 1",
      reminder: [["Asked for permission", "notif_permission"], ["Switched reminders", "notif_toggled"],
                 ["Reminders scheduled", "notif_scheduled"], ["Opened by a reminder", "notif_opened"]],
      use: [["Flew a world", "run_start"], ["Cleared a world", "world_cleared"], ["Weekly survival", "survival_start"],
            ["Bought gear", "gear_bought"], ["Upgraded gear", "gear_upgraded"], ["Picked up a health pack", "health_pack"],
            ["Short at the hangar", "shop_short"], ["Opened the store", "iap_store_open"]],
    },
    /* CoreWard (Unity, 11 December 2026): the first session is the tutorial's eleven cards (the first ten
       as card_1 to card_10, the eleventh as tutorial_done), then the first clears of tiers 1 to 5; its daily
       reminder; the descent loop and its shops. An Expedition tier won counts as a win through level_end's
       success. CoreWard/docs/ANALYTICS-VA.md. */
    coreward: {
      steps: [["tutorial", "Started the tutorial"], ["card_1", "Drilled down"], ["card_2", "Held to keep drilling"],
              ["card_3", "Went sideways"], ["card_4", "Drilled upward"], ["card_5", "Survived a falling block"],
              ["card_6", "Broke a seam"], ["card_7", "Fused four"], ["card_8", "Read the heat bar"],
              ["card_9", "Read the minerals"], ["card_10", "Cracked a coolant cache"], ["tutorial_done", "Finished the tutorial"],
              ["tier_1", "Cleared tier 1"], ["tier_2", "Cleared tier 2"], ["tier_3", "Cleared tier 3"],
              ["tier_4", "Cleared tier 4"], ["tier_5", "Cleared tier 5"]],
      headline: ["tutorial_done", "Finished the tutorial"], second: ["tier_1", "Cleared tier 1"],
      opens: ["launcher", "resume"],
      first: "Cleared a tier, day 1",
      reminder: [["Asked for permission", "notification_permission"], ["Reminders scheduled", "notification_scheduled"],
                 ["Opened by a reminder", "notification_opened"]],
      use: [["Started an Expedition tier", "level_start"], ["Continued a run", "run_continue"], ["Asked about a spare hull", "life_spent"],
            ["Bought an upgrade", "upgrade_bought"], ["Bought a drone", "drone_bought"], ["Bought a boost", "boost_bought"],
            ["Claimed a contract", "contract_claimed"], ["Given a free boost", "assist_granted"], ["Raised a drone's mastery", "mastery_up"],
            ["Asked to rate the game", "review_prompt"]],
    },
    /* AshenRise: the first session's milestones (AN.step), what players do in the hub. It has no
       reminders. Sombra/docs/ANALYTICS.md. */
    sombra: {
      steps: [["level_1_2_started", "Started level 1-2"], ["level_1_2_won", "Won level 1-2"], ["hub_seen", "Reached the hub"],
              ["first_upgrade", "First hero upgrade"], ["first_equip", "First item equipped"]],
      headline: ["level_1_2_won", "Won level 1-2"], second: ["hub_seen", "Reached the hub"],
      opens: ["launcher"],
      first: "Won a level, day 1",
      reminder: [],
      use: [["Upgraded a hero", "hero_upgrade"], ["Upgraded a skill", "skill_upgrade"], ["Equipped an item", "item_equipped"],
            ["Enhanced an item", "item_enhanced"], ["Fused in the forge", "forge_fused"], ["Opened a chest", "chest_opened"],
            ["Daily gift", "daily_gift"], ["Completed a quest", "quest_complete"], ["Opened the shop", "shop_open"]],
    },
    /* Matsuri Lights: the first day's steps (lesson, first courtyard, courtyard 3 that the closed test
       reads, the daily puzzle), and what players use. MatsuriLights/docs/ANALYTICS.md. */
    matsurilights: {
      steps: [["lesson_start", "Started the lesson"], ["lesson_done", "Finished the lesson"], ["first_level", "Lit a first courtyard"],
              ["courtyard_3", "Lit courtyard 3"], ["first_daily", "Lit the daily puzzle"]],
      headline: ["courtyard_3", "Lit courtyard 3"], second: ["lesson_done", "Finished the lesson"],
      opens: ["launcher", "reminder", "push"],
      first: "Lit a courtyard, day 1",
      // reminders (ML-037): asked after the second day's daily puzzle, at a streak of 3, or from Settings
      reminder: [["Asked, in the game's words", "notify_asked"], ["Said yes", "notify_answer:on"], ["Not now", "notify_answer:not_now"],
                 ["Refused by Android", "notify_answer:denied"], ["Blocked in settings", "notify_answer:blocked"], ["Opened by a reminder", "notif_open"]],
      use: [["Asked for a hint", "hint"], ["Lit the daily puzzle", "daily_done"], ["Played a past day", "past_open"],
            ["Shared a result", "share"], ["Opened the tournament", "league_open"], ["Lit a tournament courtyard", "league_level"],
            ["Opened Styles", "styles_open"], ["Opened the shop", "shop_open"],
            ["Rating card asked for", "review_asked"], ["Opened Rate the game", "rate_opened"], ["Sent feedback", "feedback_opened"]],
    },
    /* Reef & Seek: the first day's steps (the lesson, a first reef, reef 3 that the closed test reads, the
       Daily Reef), its reminders (RS-030) and what players use; a reef cleared counts as a win through
       level_end's success. ReefSeek/docs/ANALYTICS.md. */
    reefseek: {
      steps: [["lesson_start", "Started the lesson"], ["lesson_done", "Finished the lesson"], ["first_reef", "Cleared a first reef"],
              ["reef_3", "Cleared reef 3"], ["first_daily", "Cleared the Daily Reef"]],
      headline: ["reef_3", "Cleared reef 3"], second: ["lesson_done", "Finished the lesson"],
      opens: ["launcher", "reminder", "push"],
      first: "Cleared a reef, day 1",
      // reminders (RS-030): asked after a fish of the aquarium grows, or at a Daily Reef streak of 3
      reminder: [["Asked, in the game's words", "notify_asked"], ["Said yes", "notify_answer:on"], ["Not now", "notify_answer:not_now"],
                 ["Refused by Android", "notify_answer:denied"], ["Blocked in settings", "notify_answer:blocked"], ["Opened by a reminder", "notif_open"]],
      use: [["Daily Reef", "daily_done"], ["Took a hint", "hint"], ["Continued", "continue"], ["Bought an upgrade", "upgrade"],
            ["Called a friend", "friend"], ["Played in the aquarium", "aquarium_play"], ["Opened the aquarium", "aquarium_open"],
            ["Opened the album", "album_open"], ["Opened the tournament", "league_open"], ["Opened the shop", "shop_open"],
            ["Shared the Daily Reef", "share"]],
    },
    /* Lost Socks: the first day's steps (first sock thrown, first level, level 1-5 where reminders are
       offered, the first world), its reminders and what players use. LostSocks/docs/ANALYTICS.md. */
    lostsocks: {
      steps: [["first_shot", "Threw a first sock"], ["first_win", "Cleared a first level"], ["level_1_5", "Cleared level 1-5"],
              ["world_1", "Cleared the first world"]],
      headline: ["level_1_5", "Cleared level 1-5"], second: ["first_win", "Cleared a first level"],
      opens: ["launcher", "notification"],
      first: "Cleared a level, day 1",
      reminder: [["Asked, in the game's words", "notify_asked"], ["Said yes", "notify_answer:yes"], ["Not now", "notify_answer:not_now"],
                 ["Opened by a reminder", "notif_open"]],
      use: [["Used a booster", "booster_used"], ["Continued", "continue_used"], ["Daily gift", "gift_claimed"],
            ["Opened the Free Basket", "basket_opened"], ["Opened the shop", "shop_open"], ["Changed a setting", "setting"]],
    },
  };
  const profile = (g) => PROFILES[g] || null;

  /* ---------- the pages ---------- */
  const PAGES = {};

  PAGES.overview = (d) => {
    const today = d.series.find((r) => r.day === d.today) || { players: 0, new: 0 };
    const new30 = sumBy(d.series, (r) => r.new);
    const out = [tiles([
      [d.custom ? "Players on " + dayLabel(d.today) : "Players today", int(today.players), "active on the game day"],
      [d.custom ? "New on " + dayLabel(d.today) : "New players today", int(today.new), int(new30) + " in " + d.range + " days"],
      ["D1 return", share(d.d1.r, d.d1.n), "new players of the last 14 days"],
      ["Stickiness", share(d.stick.dau, d.stick.mau), "today / last 30 days"],
      ["Time in game", dur(d.stick.seconds), "per player today"],
      ["Money, " + d.range + " days", money(d.stick.money), "verified purchases + adverts"],
    ])];
    const byDay = new Map(d.series.map((r) => [r.day, r]));
    out.push(card("Players per day", legend([["var(--a)", "Returning"], ["var(--a2)", "New"]]),
      bars(series(d.from, d.today, (day) => { const r = byDay.get(day) || { players: 0, new: 0 };
        return { parts: [r.players - r.new, r.new], tip: dayLabel(day) + ": " + (r.players - r.new) + " returning, " + r.new + " new" }; }),
        ["var(--a)", "var(--a2)"]), dayAxis(d.from, d.today)));
    out.push(h("div", { class: "grid2" },
      card("New players by source", hbars(d.sources, sumBy(d.sources, (r) => r.n))),
      card("Versions in use, last 7 days", hbars(d.versions.map((r) => ({ label: r.label ? "Version " + r.label : "Unknown", n: r.n })),
        sumBy(d.versions, (r) => r.n)))));
    if (d.gates.length) out.push(gates(d.gates));
    return out;
  };

  function gates(list) {
    const rows = list.map((g) => {
      let status = chip("wait", "Not enough players"), reading = g.reading;
      if (g.kind === "week") {
        const w = g.week.filter((r) => r.n >= 5).map((r) => ({ dow: r.dow, rate: r.s / r.n, s: r.s, n: r.n }));
        const mon = w.find((r) => r.dow === 0);
        if (mon && w.length >= 3) {
          const collapse = w.some((r) => r.rate < mon.rate * 0.5);
          status = collapse ? chip("below", "A collapse") : chip("pass", "Dips, no collapse");
          reading += ": " + w.sort((a, b) => a.dow - b.dow).map((r) => DOW[r.dow] + " " + r.s + "/" + r.n).join(", ");
        }
      } else if (g.kind === "any") {
        status = g.num > 0 ? chip("pass", "Pass") : chip("wait", "None yet");
        reading += ": " + g.num;
      } else if (g.den >= (g.min || 5)) {
        const r = g.num / g.den;
        reading += ": " + g.num + "/" + g.den;
        if (g.kind === "line") status = r > g.line ? chip("pass", "Pass") : chip("below", "Below");
        else if (g.kind === "low") status = r < 0.25 ? chip("pass", "Rare") : chip("below", "Common");
        else status = chip("wait", "Watching");
      } else reading += g.den ? " (" + g.den + " so far)" : "";
      return h("div", { class: "gate" }, h("strong", { class: "small", text: String(g.n) }),
        h("div", null, h("div", { style: { fontWeight: 600 }, text: g.name }), h("div", { class: "small", text: reading })), status);
    });
    return card("The eight gates (GDD §21)", ...rows);
  }

  PAGES.acquisition = (d) => {
    const bySource = {};
    for (const r of d.series) bySource[r.source] = (bySource[r.source] || 0) + r.n;
    const sources = Object.keys(bySource).sort((a, b) => bySource[b] - bySource[a]);
    const top = sources.slice(0, 3);
    const total = sumBy(d.series, (r) => r.n);
    const step = (s) => sumBy(pick(d.steps, "first_session_step", s), (r) => r.players);
    const P = profile(d.game);
    /* Without a profile, the steps the game actually sent, most common first. */
    const seen = [...new Set(d.steps.filter((r) => r.name === "first_session_step").map((r) => r.value))]
      .sort((a, b) => step(b) - step(a)).map((s) => [s, s.replace(/_/g, " ")]);
    const stepList = P ? P.steps : seen;
    const out = [tiles([
      ["New players, " + d.range + " days", int(total)],
      ...(P && P.headline ? [[P.headline[1], share(step(P.headline[0]), total), "of new players, first day"], [P.second[1], share(step(P.second[0]), total)]] : []),
      ["Sources", int(sources.length)],
    ])];
    const colours = ["var(--a)", "var(--a2)", "var(--a3)"];
    out.push(card("New players per day, by source",
      legend(top.map((s, i) => [colours[i], s]).concat(sources.length > 3 ? [["var(--a3)", "others"]] : [])),
      bars(series(d.from, d.today, (day) => {
        const rows = d.series.filter((r) => r.day === day);
        const parts = top.map((s) => sumBy(rows.filter((r) => r.source === s), (r) => r.n));
        if (sources.length > 3) parts[2] += sumBy(rows.filter((r) => top.indexOf(r.source) < 0), (r) => r.n);
        const names = top.slice(0, sources.length > 3 ? 2 : 3).concat(sources.length > 3 ? ["others"] : []);
        return { parts, tip: dayLabel(day) + ": " + parts.reduce((a, b) => a + b, 0) + " new" +
          (parts.some((v) => v) ? " (" + names.map((s, i) => s + " " + parts[i]).filter((x, i) => parts[i]).join(", ") + ")" : "") };
      }), colours), dayAxis(d.from, d.today)));
    const campHead = h("tr", null, ["Source / campaign", "New", (P && P.first) || "Won a level, day 1", "D1"].map((t, i) => h("th", { class: i ? null : "left", text: t })));
    const campRows = d.campaigns.map((c) => h("tr", null,
      h("td", { class: "left", text: c.campaign ? c.source + ": " + c.campaign : c.source }),
      h("td", { text: int(c.n) }), h("td", { text: share(c.first, c.n) }), h("td", { text: share(c.d1r, c.d1n) })));
    const campTable = h("div", { class: "scroll" }, h("table", null, h("thead", null, campHead), h("tbody", null, campRows)));
    out.push(h("div", { class: "grid2" },
      card("The first day, step by step", total && stepList.length ? hbars(stepList.map(([s, l]) => ({ label: l, n: step(s) })), total) : empty()),
      card("By source and campaign", d.campaigns.length ? campTable : empty())));
    out.push(h("div", { class: "grid3" },
      card("Country", hbars(d.country, total)), card("Phone", hbars(d.model, total)), card("Android version", hbars(d.os, total))));
    return out;
  };

  PAGES.retention = (d) => {
    const size = new Map(d.sizes.map((r) => [r.fd, r.n]));
    const cell = new Map(d.cells.map((r) => [r.fd + ":" + r.k, r.r]));
    /* Curves: each day n over the cohorts old enough to have reached it. */
    const classic = [], rolling = [], counts = [];
    const lastBy = new Map();
    for (const r of d.last) { const a = lastBy.get(r.fd) || []; a.push(r); lastBy.set(r.fd, a); }
    for (let k = 1; k <= 30; k++) {
      let n = 0, r = 0, rr = 0;
      for (const [fd, s] of size) if (fd + k <= d.today) {
        n += s; r += cell.get(fd + ":" + k) || 0;
        rr += sumBy((lastBy.get(fd) || []).filter((x) => x.lastk >= k), (x) => x.n);
      }
      classic.push(n >= 5 ? r / n : null); rolling.push(n >= 5 ? rr / n : null);
      counts.push({ n, r, rr });
    }
    /* The tiles: returned / cohort size, over every cohort old enough for that day. */
    const at = (k) => { let n = 0, r = 0;
      for (const [fd, sz] of size) if (fd + k <= d.today) { n += sz; r += cell.get(fd + ":" + k) || 0; }
      return share(r, n); };
    const out = [tiles([["D1", at(1)], ["D7", at(7)], ["D30", at(30)],
      ["Came back after a week away", int(d.returned), "in " + d.range + " days"]])];
    out.push(card("Return curve, day 1 to day 30",
      legend([["var(--a)", "Classic: played exactly on day n"], ["var(--a2)", "Rolling: day n or any day after"]]),
      curve([classic, rolling], ["var(--a)", "var(--a2)"], (k) => { const c = counts[k];
        return "D" + (k + 1) + ": " + (c.n >= 5 ? "classic " + c.r + "/" + c.n + " · rolling " + c.rr + "/" + c.n
          : c.n ? "only " + c.n + " players old enough, too few to draw" : "no players old enough yet"); }),
      axis(["D1", "D8", "D15", "D22", "D30"])));
    /* The table shows the last month (or the range, if longer); the curve above
       also uses the month before, so that D30 has cohorts old enough to read. */
    const cohorts = d.sizes.filter((r) => r.n > 0 && r.fd > d.today - Math.max(d.range, 31));
    if (!cohorts.length) out.push(card("Retention by cohort, day by day", empty()));
    else {
      const head = h("tr", null, h("th", { class: "left", text: "First day" }), h("th", { text: "New" }), d.cols.map((k) => h("th", { text: "D" + k })));
      const body = cohorts.map((c) => h("tr", null, h("td", { class: "left", text: dayLabel(c.fd) }), h("td", { text: int(c.n) }),
        d.cols.map((k) => {
          if (c.fd + k > d.today) return h("td", { text: "–", style: { color: "var(--muted)" } });
          const v = (cell.get(c.fd + ":" + k) || 0) / c.n, a = Math.min(0.92, v * 2.5);
          return h("td", { text: (cell.get(c.fd + ":" + k) || 0) + "/" + c.n, style: { background: "rgba(53,163,255," + a.toFixed(2) + ")", color: a > 0.55 ? "#05070e" : "var(--text)", fontWeight: 600 } });
        })));
      out.push(card("Retention by cohort, day by day",
        h("div", { class: "small", text: "One row per first day. Each cell: of that day's new players, how many played again exactly n days later." }),
        h("div", { class: "scroll", style: { maxHeight: "560px" } }, h("table", null, h("thead", null, head), h("tbody", null, body)))));
    }
    const seg = (title, rows, fmt) => h("div", null, h("div", { class: "small", text: title }),
      hbars(rows.map((r) => ({ label: fmt ? fmt(r.label) : r.label, n: r.r, of: r.n })), null, (r) => share(r.n, r.of)));
    out.push(h("div", { class: "grid2" },
      card("D7 return, by what happened on day one",
        seg("Source", d.segments.source),
        d.segments.loom.length ? seg("First loom or rung", d.segments.loom, tierName) : null,
        d.segments.first.length ? seg("First day's result", d.segments.first) : null),
      card("Streak on the last day played", h("div", { class: "small", text: "Players who stopped (7 days without playing), by the streak they had" }),
        hbars(["1", "2", "3", "4–6", "7–13", "14+"].map((l) => ({ label: l, n: (d.churn.find((r) => r.label === l) || {}).n || 0 })),
          sumBy(d.churn, (r) => r.n) || null))));
    return out;
  };

  function curve(lines, colours, tip) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 580 200"); svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "retention curves");
    svg.style.width = "100%"; svg.style.height = "200px";
    for (const y of [0, 50, 100, 150, 199]) {
      const l = document.createElementNS(NS, "line");
      l.setAttribute("x1", 0); l.setAttribute("x2", 580); l.setAttribute("y1", y); l.setAttribute("y2", y);
      l.setAttribute("stroke", "var(--soft)"); l.setAttribute("vector-effect", "non-scaling-stroke"); svg.appendChild(l);
    }
    const top = Math.max(0.1, ...lines.flat().filter((v) => v !== null));
    lines.forEach((vals, i) => {
      const pts = vals.map((v, k) => v === null ? null : (k * 20) + "," + (200 - (v / top) * 196).toFixed(1)).filter(Boolean);
      if (pts.length < 2) return;
      const p = document.createElementNS(NS, "polyline");
      p.setAttribute("points", pts.join(" ")); p.setAttribute("fill", "none"); p.setAttribute("stroke", colours[i]);
      p.setAttribute("stroke-width", "2.5"); p.setAttribute("vector-effect", "non-scaling-stroke"); svg.appendChild(p);
    });
    /* A tap picks the nearest day: a guide line and a dot on each curve, and the counts above.
       Zero-length round-capped lines make dots that stay round although the drawing stretches. */
    const n = lines[0].length, step = 580 / Math.max(1, n - 1);
    const mark = document.createElementNS(NS, "g");
    svg.appendChild(mark);
    const line = readout("Tap the curve to see its numbers.");
    let at = -1;
    svg.classList.add("tap");
    svg.addEventListener("click", (e) => {
      const rect = svg.getBoundingClientRect();
      const k = Math.max(0, Math.min(n - 1, Math.round((e.clientX - rect.left) / rect.width * (n - 1))));
      mark.replaceChildren();
      if (k === at) { at = -1; line.textContent = line.dataset.hint; line.classList.remove("on"); return; }
      at = k;
      const seg = (x1, y1, x2, y2, colour, width, cap) => {
        const l = document.createElementNS(NS, "line");
        l.setAttribute("x1", x1); l.setAttribute("y1", y1); l.setAttribute("x2", x2); l.setAttribute("y2", y2);
        l.setAttribute("stroke", colour); l.setAttribute("stroke-width", width); l.setAttribute("vector-effect", "non-scaling-stroke");
        if (cap) l.setAttribute("stroke-linecap", "round");
        mark.appendChild(l);
      };
      seg(k * step, 0, k * step, 200, "var(--text-dim)", 1);
      lines.forEach((vals, i) => { if (vals[k] !== null) { const y = 200 - (vals[k] / top) * 196; seg(k * step, y, k * step, y, colours[i], 9, true); } });
      line.textContent = tip ? tip(k) : "";
      line.classList.add("on");
    });
    return h("div", null, line, svg);
  }

  PAGES.engagement = (d) => {
    const k = d.k;
    const out = [tiles([[d.custom ? "Players on " + dayLabel(d.today) : "Players today", int(k.dau)], ["This week", int(k.wau), "rolling 7 days"], ["This month", int(k.mau), "rolling 30 days"],
      ["Sittings a day", k.spd ? k.spd.toFixed(1) : "–", "per active player"], ["Time in game", dur(k.seconds), "per player per day"]])];
    const hmax = Math.max(1, ...d.heat.map((r) => r.n));
    const grid = h("div", { class: "heat", role: "img", "aria-label": "sittings by hour and weekday" });
    const heatLine = readout("Tap a square to see its numbers.");
    grid.addEventListener("click", (e) => { const c = e.target.closest("[data-tip]"); if (c) pickOne(grid, c, heatLine, c.dataset.tip); });
    for (let w = 0; w < 7; w++) {
      grid.appendChild(h("span", { class: "small", text: DOW[w] }));
      for (let hr = 0; hr < 24; hr++) {
        const n = (d.heat.find((r) => r.dow === w && r.hour === hr) || {}).n || 0;
        const tip = DOW[w] + " " + String(hr).padStart(2, "0") + ":00–" + String(hr).padStart(2, "0") + ":59: " + int(n) + (n === 1 ? " sitting" : " sittings");
        grid.appendChild(h("div", { class: "tap", title: tip, "data-tip": tip, style: { background: "rgba(53,163,255," + (0.06 + 0.86 * n / hmax).toFixed(2) + ")" } }));
      }
    }
    grid.appendChild(h("span"));
    for (let hr = 0; hr < 24; hr++) grid.appendChild(h("span", { class: "small", style: { textAlign: "center" }, text: hr % 3 ? "" : String(hr) }));
    out.push(card("When they play", h("div", { class: "small", text: "Sittings by hour and weekday, on each player's own clock" }), heatLine, h("div", { class: "scroll" }, grid)));
    const LB = ["< 1 m", "1–2 m", "2–5 m", "5–10 m", "10–20 m", "20 m +"];
    const lt = sumBy(d.lengths, (r) => r.n);
    const fw = sumBy(d.firstWeek, (r) => r.n);
    out.push(h("div", { class: "grid2" },
      card("Sitting length", h("div", { class: "small", text: "Median " + dur(d.median) }),
        hbars(LB.map((l, i) => ({ label: l, n: (d.lengths.find((r) => r.b === i) || {}).n || 0 })), lt || null)),
      card("Days played in the first week", h("div", { class: "small", text: "New players whose first week is over" }),
        hbars([1, 2, 3, 4, 5, 6, 7].map((n) => ({ label: n + (n === 1 ? " day" : " days"), n: (d.firstWeek.find((r) => r.days === n) || {}).n || 0 })), fw || null))));
    /* "name" counts players who sent the event; "name:value" those whose dimension (state, result
       or kind, whichever the API split that event by) was that value. */
    const t = (key) => { const [n, v] = key.split(":");
      return v === undefined ? sumBy(pick(d.totals, n, ""), (r) => r.players) : sumBy(pick(d.answers || [], n, v), (r) => r.players); };
    const open = (c) => sumBy(pick(d.opens, "app_open", c), (r) => r.events);
    const ot = sumBy(d.opens, (r) => r.events);
    const P = profile(d.game);
    const causes = P ? P.opens : [...new Set(d.opens.map((r) => r.value))];
    out.push(h("div", { class: "grid3" },
      card("What opened the game", causes.length ? hbars(causes.map((c) => ({ label: c, n: open(c) })), ot || null) : empty()),
      card("Reminders", P && P.reminder.length ? hbars(P.reminder.map(([l, n]) => ({ label: l, n: t(n) })), null) : empty("No reminder events defined for this game."),
        d.delivery ? h("div", { class: "small", text: "Notifications since " + dayLabel(Math.max(d.delivery.from, 0)) + ": posted " + int(d.delivery.posted || 0) +
          ", skipped (already played) " + int(d.delivery.skipped || 0) + ", blocked by the phone " + int(d.delivery.blocked || 0) + " (firings, not players)" }) : null),
      card("What they use", h("div", { class: "small", text: "Share of player-days" }),
        P ? hbars(P.use.map(([l, n]) => ({ label: l, n: t(n) })), d.playerDays || null) : empty("No features defined for this game."))));
    return out;
  };

  /* Pocket Foundry: orders, players, the economy (docs/ANALYTICS.md in the game's repository). */
  function foundryProgress(d) {
    const P = d.players, filled = sumBy(d.orders, (r) => r.filled);
    const tot = (name) => (d.places.find((r) => r.name === name) || { n: 0 }).n;
    const out = [tiles([
      ["Players", int(P.length), "since " + dayLabel(d.since)],
      ["Orders filled", int(filled), "first fills and re-solves, by player"],
      ["Repairs", int(tot("repair")), "places repaired"],
      ["Workshop collections", int(tot("workshop_collect"))],
    ])];
    out.push(card("Players, latest first", h("div", { class: "small", text: "Each install's most recent state. The id is the first part of the one shown in the game's Playtest notes." }),
      P.length ? table(["Install", "Phone", "Last seen", "Orders filled", "Repairs", "Furthest island", "Season tier", "Streak", "Days played", "Events"],
        P.map((p) => [p.install, p.model || "unknown", p.t ? new Date(p.t).toISOString().slice(5, 16).replace("T", " ") : "–",
          int(p.u.orders_filled || 0), int(p.u.repairs || 0), p.u.furthest_island || "–", p.u.season_tier ?? "–", p.u.streak ?? "–", p.u.days_played ?? "–", int(p.events)]))
        : empty()));
    out.push(card("Orders", h("div", { class: "small", text: "Opened and filled count players; perfect, left, failed runs and hints count times." }),
      d.orders.length ? h("div", { class: "scroll" }, table(["Order", "Kind", "Opened", "Filled", "Perfect", "Left unfilled", "Failed runs", "Hints", "Solutions"],
        d.orders.map((o) => [o.level, o.kind || "", int(o.opened), int(o.filled), int(o.perfect), int(o.left_), int(o.failed), int(o.hints), int(o.solutions)]))) : empty()));
    const led = (cur, dir) => d.ledger.filter((r) => r.currency === cur && r.dir === dir);
    out.push(h("div", { class: "grid3" },
      ...["cogs", "crystals", "hints"].map((cur) => card("The " + cur + " ledger",
        h("div", { class: "small", text: "In " + int(sumBy(led(cur, "earn_virtual_currency"), (r) => r.total)) + ", out " + int(sumBy(led(cur, "spend_virtual_currency"), (r) => r.total)) }),
        hbars(led(cur, "earn_virtual_currency").map((r) => ({ label: "+ " + r.what, n: r.total }))
          .concat(led(cur, "spend_virtual_currency").map((r) => ({ label: "− " + r.what, n: r.total }))), null)))));
    out.push(h("div", { class: "grid2" },
      card("Why runs failed", d.fails.length ? hbars(d.fails.map((r) => ({ label: String(r.code || "unknown").toLowerCase().replace(/_/g, " "), n: r.n })), sumBy(d.fails, (r) => r.n)) : empty()),
      card("Islands and industry", hbars([["Repairs", "repair"], ["Building upgrades", "building_upgrade"], ["Levels switched on", "level_running"], ["New looks seen", "tier_seen"],
        ["Connections built", "connection_built"], ["Decorations placed", "decoration_bought"], ["Workshop stores", "store_upgrade"], ["Contracts paid", "contract_paid"],
        ["Daily rewards", "daily_reward"], ["Season rewards claimed", "tier_claimed"]].map(([l, n]) => ({ label: l, n: tot(n) })), null))));
    return out;
  }

  /* Paper Squadron: the worlds, how runs end, the two currencies, health packs and the hangar's
     pull toward the store (PaperSquadron/docs/ANALYTICS-VA.md). */
  function squadronProgress(d) {
    const W = d.worlds;
    const out = [tiles([
      ["Runs flown", int(sumBy(W, (r) => r.runs)), "since " + dayLabel(d.since)],
      ["Worlds won", int(sumBy(W, (r) => r.won)), "level_end with success"],
      ["Health packs", int(d.packs.n || 0), int(d.packs.healed || 0) + " hull restored"],
      ["Sent to the store", int(d.short.n || 0), "short of folds or stars in the hangar"],
    ])];
    out.push(card("Worlds", h("div", { class: "small", text: "Players count installs; won, shot down or failed and left count runs." }),
      W.length ? table(["World", "Players", "Runs", "Won", "Shot down or failed", "Left", "Bosses beaten"],
        W.map((r) => [r.world, int(r.players), int(r.runs), int(r.won), int(r.lost), int(r.left_), int(r.bosses)])) : empty()));
    const led = (cur, dir) => d.ledger.filter((r) => r.currency === cur && r.dir === dir);
    const total = (cur, dir) => int(sumBy(led(cur, dir), (r) => r.total));
    out.push(h("div", { class: "grid2" },
      ...["folds", "stars"].map((cur) => card("The " + cur + " ledger",
        h("div", { class: "small", text: "In " + total(cur, "earn_virtual_currency") + ", out " + total(cur, "spend_virtual_currency") }),
        hbars([{ label: "Earned", n: sumBy(led(cur, "earn_virtual_currency"), (r) => r.total) },
               { label: "Spent", n: sumBy(led(cur, "spend_virtual_currency"), (r) => r.total) }], null)))));
    out.push(h("div", { class: "grid2" },
      card("Why runs ended", d.ends.length ? hbars(d.ends.map((r) => ({ label: String(r.reason || "unknown").replace(/_/g, " "), n: r.n })), sumBy(d.ends, (r) => r.n)) : empty()),
      card("Gear bought", d.gear.length ? hbars(d.gear.map((r) => ({ label: r.item, n: r.n })), null) : empty())));
    return out;
  }

  /* AshenRise: levels, heroes, what kills, bosses, the three balances, finds and the hub
     (Sombra/docs/ANALYTICS.md, section 6). */
  const RARITY = ["Common", "Rare", "Epic", "Legendary", "Mythic", "Immortal"];
  function ashenProgress(d) {
    const L = d.levels, tot = (name) => (d.places.find((r) => r.name === name) || { n: 0 }).n;
    const won = sumBy(L, (r) => r.won), runs = sumBy(L, (r) => r.won + r.lost + r.left_);
    const out = [tiles([
      ["Levels won", share(won, runs), "of runs finished or left, since " + dayLabel(d.since)],
      ["Deaths", int(tot("player_died"))],
      ["Bosses beaten", int(sumBy(d.bosses, (r) => r.won)), "of " + int(sumBy(d.bosses, (r) => r.fights)) + " boss fights"],
      ["Worlds reached", int(tot("world_reached")), int(tot("career_complete")) + " careers completed"],
    ])];
    out.push(card("Levels", h("div", { class: "small", text: "Players count installs that started the level; cleared, those that won it at least once. Won, lost and left count runs; AUTO counts runs started on AUTO." }),
      L.length ? table(["Level", "Players", "Cleared", "Starts", "Won", "Lost", "Left", "AUTO"],
        L.map((r) => [r.level, int(r.players), int(r.cleared), int(r.starts), int(r.won), int(r.lost), int(r.left_), int(r.auto)])) : empty()));
    out.push(h("div", { class: "grid2" },
      card("By hero", d.heroes.length ? table(["Hero", "Players", "Won", "Lost", "Left"],
        d.heroes.map((r) => [r.hero || "unknown", int(r.players), int(r.won), int(r.lost), int(r.left_)])) : empty()),
      card("What killed the hero", d.killers.length ? hbars(d.killers.map((r) => ({ label: String(r.killer || "unknown").replace(/_/g, " "), n: r.n })), sumBy(d.killers, (r) => r.n)) : empty())));
    out.push(h("div", { class: "grid2" },
      card("Bosses", d.bosses.length ? table(["Boss", "Players", "Fights", "Won"],
        d.bosses.map((r) => [String(r.boss || "unknown").replace(/_/g, " "), int(r.players), int(r.fights), int(r.won)])) : empty()),
      card("Items found, by rarity", d.found.length ? hbars(RARITY.map((name, i) => ({ label: name, n: sumBy(d.found.filter((r) => +r.rarity === i), (r) => r.n) }))
        .filter((r) => r.n), sumBy(d.found, (r) => r.n)) : empty())));
    const led = (cur, dir) => d.ledger.filter((r) => r.currency === cur && r.dir === dir);
    out.push(h("div", { class: "grid3" },
      ...["gold", "gems", "souls"].map((cur) => card("The " + cur + " ledger",
        h("div", { class: "small", text: "In " + int(sumBy(led(cur, "earn_virtual_currency"), (r) => r.total)) + ", out " + int(sumBy(led(cur, "spend_virtual_currency"), (r) => r.total)) }),
        hbars(led(cur, "earn_virtual_currency").slice(0, 8).map((r) => ({ label: "+ " + r.what, n: r.total }))
          .concat(led(cur, "spend_virtual_currency").slice(0, 8).map((r) => ({ label: "− " + r.what, n: r.total }))), null)))));
    out.push(h("div", { class: "grid2" },
      card("Heroes joined", d.joined.length ? hbars(d.joined.map((r) => ({ label: r.hero + (r.how ? ", by " + r.how : ""), n: r.n })), null) : empty()),
      card("The hub", hbars([["Hero upgrades", "hero_upgrade"], ["Skill upgrades", "skill_upgrade"], ["Skills equipped", "skill_equipped"], ["Items equipped", "item_equipped"],
        ["Items enhanced", "item_enhanced"], ["Forge fusions", "forge_fused"], ["Redeemed upgrades", "redeemed_upgrade"], ["Chests opened", "chest_opened"],
        ["Armoury buys", "armoury_bought"], ["Quests completed", "quest_complete"], ["Daily gifts", "daily_gift"], ["Supply crates", "supply_crate"],
        ["Specials used", "special_used"], ["Commanders joined", "commander_joined"]].map(([l, n]) => ({ label: l, n: tot(n) })), null))));
    const P = d.players;
    out.push(card("Players, latest first", h("div", { class: "small", text: "Each install's most recent state, from its user properties." }),
      P.length ? table(["Install", "Phone", "Last seen", "Furthest level", "Heroes", "Main hero", "Power", "Days played", "Streak", "Events"],
        P.map((p) => { const f = +p.u.furthest_level || 0;
          return [p.install, p.model || "unknown", p.t ? new Date(p.t).toISOString().slice(5, 16).replace("T", " ") : "–",
            /* world × 10 + level, ten levels a world, so 1-10 arrives as 20 */
            f ? Math.floor((f - 1) / 10) + "-" + ((f - 1) % 10 + 1) : "–", p.u.heroes ?? "–", p.u.main_hero || "–", p.u.power ?? "–",
            p.u.days_played ?? "–", p.u.streak ?? "–", int(p.events)]; })) : empty()));
    return out;
  }

  /* Matsuri Lights and Reef & Seek: the same page, each in its own words. */
  const PUZZLE = {
    matsurilights: { one: "Courtyard", many: "courtyards", won: "Lit", money: "Coins", purse: "coins", total: "levels_lit", totalName: "Courtyards lit", fest: true,
      kinds: { course: "The festivals", daily: "Daily", past: "Past days and friends", league: "Week's tournament", market: "Night market", bonus: "Bonus courtyards" },
      also: [["Village pieces", "village_build"], ["Neighbours", "village_guest"], ["Festivals finished", "festival_done"], ["Decorations got", "style"]] },
    reefseek: { one: "Reef", many: "reefs", won: "Won", money: "Pearls", purse: "pearls", total: "best", totalName: "Deepest reef", fest: false,
      kinds: { course: "The dive", daily: "Daily", past: "Past days", league: "Week's tournament" },
      also: [["Second chances", "continue"], ["Upgrades", "upgrade"], ["New seas", "sea"], ["Friends joined", "friend"], ["Aquarium played", "aquarium_play"]] },
  };
  function puzzleProgress(d) {
    const W = PUZZLE[d.pz], L = d.levels, fd = d.firstDay;
    const players = sumBy(d.best, (r) => r.n), atLeast = (k) => sumBy(d.best.filter((r) => r.best >= k), (r) => r.n);
    const born = (vc) => fd.filter((r) => vc === null || r.vc === vc);
    const newbies = (vc) => sumBy(born(vc), (r) => r.n), fdAtLeast = (vc, k) => sumBy(born(vc).filter((r) => r.best >= k), (r) => r.n);
    const med = (() => { let k = 0; for (const r of d.best) { k += r.n; if (k * 2 >= players) return r.best; } return null; })();
    const P = (name) => d.places.find((r) => r.name === name) || { n: 0, players: 0 };
    const verb = W.won.toLowerCase(), STEPS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 50, 75, 100];
    const top = d.best.length ? Math.max(...d.best.map((r) => r.best)) : 0;
    const out = [tiles([
      ["Players on " + W.many, int(players), "since " + dayLabel(d.since)],
      [W.won + " by each player", med === null ? "–" : String(med), "median, different " + W.many],
      [W.won + " 10 or more", share(atLeast(10), players), "of those players"],
      ["New players, 4 or more", share(fdAtLeast(null, 4), newbies(null)), verb + " on their first day"]])];
    const vcs = [...new Set(fd.map((r) => r.vc))].sort((a, b) => b - a);
    out.push(card("New players' first day, by version", h("div", { class: "small", text: "New players, by the version they started on, and how many " + verb + " at least that many " + W.many + " that day. Those who never opened one are counted." }),
      vcs.length ? table(["Version", "New", "1", "2", "4", "7", "10", "15"],
        vcs.map((v) => [v ? String(v) : "unknown", int(newbies(v))].concat([1, 2, 4, 7, 10, 15].map((k) => share(fdAtLeast(v, k), newbies(v)))))) : empty()));
    out.push(h("div", { class: "grid2" },
      card("How far players get", h("div", { class: "small", text: "Players who " + verb + " at least that many different " + W.many + " in the range, of every player who opened one." }),
        players ? hbars(STEPS.filter((k) => k <= Math.max(top, 10)).map((k) => ({ label: k + (k === 1 ? " " + W.one.toLowerCase() : " " + W.many), n: atLeast(k) })), players) : empty()),
      card("The lesson", h("div", { class: "small", text: "Players, in the range." }),
        hbars([["Started it", "lesson_start"], ["Finished it", "lesson_done"], ["Skipped it", "lesson_skip"]].map(([l, n]) => ({ label: l, n: P(n).players })), P("lesson_start").players || null))));
    const time = (r) => (r.seconds === null || r.seconds === undefined ? "–" : dur(r.seconds));
    const rows = (some) => table([W.one, "Players", W.won].concat(W.fest ? [] : ["Lost"], ["Left", "Time", "Hints"]),
      some.map((r) => [(W.fest ? "Festival " + r.f + ", " + r.lv : "Reef " + r.lv), int(r.players), share(r.won, r.players)]
        .concat(W.fest ? [] : [int(r.lost)], [int(r.left_), time(r), int(r.hints || 0)])));
    out.push(card(W.one + " by " + W.one.toLowerCase(), h("div", { class: "small", text: "Players: installs that opened it. " + W.won + ": of them, those who finished it. Left: times somebody went back without finishing. Time: the middle one of those finished. Hints: in all." }),
      L.length ? rows(L.slice(0, 24)) : empty(),
      L.length > 24 ? h("details", null, h("summary", { class: "small", text: "The other " + (L.length - 24), style: { cursor: "pointer", padding: "12px 0" } }), rows(L.slice(24))) : null));
    out.push(card("Ways to play", d.kinds.length ? table(["Where", "Players", "Started", W.won].concat(W.fest ? [] : ["Lost"], ["Left"]),
      d.kinds.map((r) => [W.kinds[r.kind] || String(r.kind || "unknown"), int(r.players), int(r.starts), int(r.won)].concat(W.fest ? [] : [int(r.lost)], [int(r.left_)]))) : empty()));
    const led = (dir) => d.ledger.filter((r) => r.dir === dir && r.total > 0);
    out.push(h("div", { class: "grid2" },
      card(W.money, h("div", { class: "small", text: "In " + int(sumBy(led("earn"), (r) => r.total)) + ", out " + int(sumBy(led("spend"), (r) => r.total)) }),
        hbars(led("earn").slice(0, 8).map((r) => ({ label: "+ " + String(r.what || "other").replace(/_/g, " "), n: r.total }))
          .concat(led("spend").slice(0, 8).map((r) => ({ label: "− " + String(r.what || "other").replace(/_/g, " "), n: r.total }))), null)),
      card("What else they did", h("div", { class: "small", text: "Times, in the range." }),
        hbars(W.also.concat([["Dailies done", "daily_done"], ["Hints", "hint"], ["Ranking opened", "league_open"], ["Shop opened", "shop_open"], ["Shared", "share"],
          ["Prize videos", "rewarded_ad_completed"], ["Other adverts", "interstitial_shown"]]).map(([l, n]) => ({ label: l, n: P(n).n })), null))));
    const PL = d.players;
    out.push(card("Players, latest first", h("div", { class: "small", text: "Each install's most recent state, from its user properties." }),
      PL.length ? table(["Install", "Phone", "Last seen", W.totalName, W.money, "Days played", "Streak", "Version", "Events"],
        PL.map((p) => [p.install, p.model || "unknown", p.t ? new Date(p.t).toISOString().slice(5, 16).replace("T", " ") : "–",
          p.u[W.total] ?? "–", p.u[W.purse] ?? "–", p.u.days_played ?? "–", p.u.streak ?? "–", p.u.version_code ?? "–", int(p.events)])) : empty()));
    return out;
  }

  PAGES.progress = (d) => {
    if (d.pz) return puzzleProgress(d);
    if (d.pf) return foundryProgress(d);
    if (d.ps) return squadronProgress(d);
    if (d.ash) return ashenProgress(d);
    if (d.note) return [card(null, empty(d.note))];
    const journey = journeyCards(d.journey);
    const old = loomOld(d);
    if (!journey.length) return old;
    return journey.concat(old.length && (d.results.length || (d.rungs || []).length)
      ? [card("Loom 1.x, before 2.0", h("div", { class: "small", text: "The daily looms and the climb, as builds up to 47 sent them. 2.0 adds nothing here." }))].concat(old) : []);
  };

  /* Loom 2.0's journey (versionCode 48 on): where players stop, level by level. */
  const TIERS = { own: "", hard: "hard", easy: "breather" };
  function journeyCards(J) {
    if (!J || (!J.levels.length && !J.players.length)) return [];
    const L = J.levels, top = L.length ? Math.max(...L.map((r) => r.lv)) : 0;
    const best = J.best || [], players = sumBy(best, (r) => r.n);
    const atLeast = (lv) => sumBy(best.filter((r) => r.best >= lv), (r) => r.n);
    const fd = J.firstDay || [], newbies = sumBy(fd, (r) => r.n);
    const fdAtLeast = (lv) => sumBy(fd.filter((r) => r.best >= lv), (r) => r.n);
    const med = (() => { let k = 0; for (const r of best) { k += r.n; if (k * 2 >= players) return r.best; } return null; })();
    const P = (name, value) => J.places.filter((r) => r.name === name && (value === undefined || r.value === value));
    const pn = (name) => sumBy(P(name), (r) => r.n);
    const out = [tiles([
      ["Players on the journey", int(players), "since " + dayLabel(J.since)],
      ["Furthest level, median", med === null ? "–" : String(med), "solved, per player"],
      ["Reached level 10", share(atLeast(10), players), "solved it"],
      ["New players past level 3", share(fdAtLeast(3), newbies), "on their first day"]])];
    const STEPS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 40, 60, 80, 100, 140, 180].filter((lv) => lv <= Math.max(top, 10));
    out.push(h("div", { class: "grid2" },
      card("How far players get", h("div", { class: "small", text: "Players who solved at least that level, of every player who opened one, in the range." }),
        hbars(STEPS.map((lv) => ({ label: "Level " + lv, n: atLeast(lv) })), players || null)),
      card("New players, first day", h("div", { class: "small", text: "Of new players on 2.0, how many solved at least that level on the day they installed. Those who never opened a level count as none." }),
        hbars([0].concat(STEPS.slice(0, 9)).map((lv) => ({ label: lv ? "Level " + lv : "Opened the game", n: lv ? fdAtLeast(lv) : newbies })), newbies || null))));
    out.push(card("Level by level", h("div", { class: "small", text: "Players: installs that opened the level. Solved: of them, those who solved it. Lives lost: given up when out of tries; left: walked away after a wrong order. Stars and orders: average per solve. Time: average first solve. Boosters: hints, cuts, extra tries, continues, lives." }),
      L.length ? table(["Level", "Chapter", "Kind", "Players", "Solved", "Lives lost", "Left", "Stars", "Orders", "Time", "Hints", "Boosters"],
        L.map((r) => ["Level " + r.lv, RUNGS[r.ch] || (r.ch ? String(r.ch) : "–"), TIERS[r.tier] === undefined ? (r.tier || "–") : TIERS[r.tier] || "–",
          int(r.players), share(r.solvers, r.players), int(r.failed), int(r.left_),
          r.stars === null ? "–" : r.stars.toFixed(1), r.attempts === null ? "–" : r.attempts.toFixed(1), dur(r.seconds), int(r.hints), int(r.boosters)])) : empty()));
    const B = J.boosters || [];
    const KIND = { "hint_taken:hint": "Hint", "hint_taken:cut": "Cut a move", "extra_weave_taken:tries": "+2 tries", "extra_weave_taken:continue": "Continue (+3)",
                   "extra_weave_taken:lives": "Refill lives", "extra_weave_taken:life": "One life" };
    out.push(h("div", { class: "grid2" },
      card("Boosters", B.length ? table(["Booster", "Paid with", "Used", "Players"],
        B.map((r) => [KIND[r.name + ":" + r.kind] || (r.name + " " + r.kind), r.source === "ad" ? "advert" : (r.source || "–"), int(r.n), int(r.players)])) : empty()),
      card("The shop, offers and the daily puzzle", hbars([["Shop opened", pn("shop_opened")],
        ["Offer: out of tries", sumBy(P("offer_shown", "fail"), (r) => r.n)], ["Offer: out of lives", sumBy(P("offer_shown", "nolives"), (r) => r.n)],
        ["Offer: short of coins", sumBy(P("offer_shown", "poor"), (r) => r.n)], ["Rewarded adverts watched", pn("rewarded_ad_completed")],
        ["Adverts between levels", pn("interstitial_shown")], ["Purchases completed", pn("purchase_completed")],
        ["Daily puzzle started", pn("puzzle_started")], ["Daily puzzle solved", pn("puzzle_solved")], ["Daily puzzle failed", pn("puzzle_failed")],
        ["Help opened", pn("help_opened")], ["Shared", pn("share_pressed")], ["Asked for a review", pn("review_requested")]].map(([l, v]) => ({ label: l, n: v })), null))));
    const PL = J.players;
    out.push(card("Players, latest first", h("div", { class: "small", text: "Each install's most recent state, from its user properties." }),
      PL.length ? table(["Install", "Phone", "Last seen", "Last level solved", "Days played", "Daily streak", "Payer", "Version", "Events"],
        PL.map((p) => [p.install, p.model || "unknown", p.t ? new Date(p.t).toISOString().slice(5, 16).replace("T", " ") : "–",
          p.u.best_level ?? "–", p.u.days_played ?? "–", p.u.streak ?? "–", p.u.payer ? "yes" : "no", p.u.app_version || "–", int(p.events)])) : empty()));
    return out;
  }

  /* Loom 1.x: the daily looms and the climb. */
  function loomOld(d) {
    const looms = ["e", "n", "h", ""].filter((l) => d.results.some((r) => r.loom === l) || pick(d.opened, "puzzle_started", l).length);
    const climb = climbCards(d);
    if (!looms.length) return climb.length ? climb : [card("The day, per loom", empty())];
    const n = (l, res) => (d.results.find((r) => r.loom === l && r.result === res) || {}).n || 0;
    const all = (res) => sumBy(d.results.filter((r) => r.result === res), (r) => r.n);
    const resolved = all("solved") + all("failed") + all("left");
    const out = [tiles([["Solved", share(all("solved"), resolved), "of days touched"], ["Left unfinished", share(all("left"), resolved)],
      ["Current streak", d.streak === null ? "–" : d.streak + (d.streak === 1 ? " day" : " days"), "median, players today"],
      ["Quilt squares", d.quilt === null ? "–" : int(d.quilt), "median, all players"]])];
    out.push(card("The day, per loom", h("div", { class: "small", text: "Played: players who started at least one try on that loom, counted once a day. Solved, failed and left: the last word on each day touched." }),
      table(["Loom", "Played", "Solved", "Failed", "Left", "Median time to solve"],
      looms.map((l) => { const tot = n(l, "solved") + n(l, "failed") + n(l, "left");
        return [LOOMS[l], int(sumBy(pick(d.opened, "puzzle_started", l), (r) => r.players)),
                share(n(l, "solved"), tot), share(n(l, "failed"), tot), share(n(l, "left"), tot), dur(d.secs[l])]; }))));
    out.push(h("div", { class: "grid3" }, looms.filter((l) => l).map((l) => {
      const rows = d.tries.filter((r) => r.loom === l);
      return card("Tries to solve: " + LOOMS[l], hbars([1, 2, 3, 4, 5].map((t) => ({ label: t === 5 ? "5+" : String(t), n: (rows.find((r) => r.t === t) || {}).n || 0 })),
        sumBy(rows, (r) => r.n) || null));
    })));
    const wk = h("tbody", null, looms.map((l) => h("tr", null, h("td", { class: "left", text: LOOMS[l] }), DOW.map((x, i) => {
      const r = d.weekday.find((w) => w.loom === l && w.dow === i) || { solved: 0, failed: 0 };
      const tot = r.solved + r.failed;
      if (!tot) return h("td", { text: "–", style: { color: "var(--muted)" } });
      const v = r.solved / tot, a = Math.max(0.08, Math.min(0.9, v));
      return h("td", { text: r.solved + "/" + tot, style: { background: "rgba(53,163,255," + a.toFixed(2) + ")", color: a > 0.55 ? "#05070e" : "var(--text)", fontWeight: 600 } });
    }))));
    out.push(card("Solve rate by weekday (gate 7)", h("div", { class: "scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", { class: "left", text: "Loom" }), DOW.map((x) => h("th", { text: x })))), wk))));
    const L = d.ladder || {};
    const ev = (name) => sumBy(pick(d.events, name, ""), (r) => r.events);
    out.push(h("div", { class: "grid2" },
      card("The ladder: days played, ever", hbars([["1 day", L.d1], ["3 days", L.d3], ["7 days", L.d7], ["14 days", L.d14], ["30 days", L.d30],
        ["60 days", L.d60], ["100 days", L.d100]].map(([l, v]) => ({ label: l, n: v || 0 })), L.d1 || null,
        (r) => share(r.n, L.d1))),
      card("Looms, hints and milestones", hbars([["Loom advice shown", ev("loom_advice_shown")], ["Loom advice taken", ev("loom_advice_taken")],
        ["Hints taken", ev("hint_taken")], ["Extra weaves taken", ev("extra_weave_taken")], ["Archive days opened", ev("archive_opened")],
        ["Streak of 7 days or more, today", (d.s7 && d.s7.s7) || 0]].concat(d.milestones.map((m) => ["Milestone " + m.value, m.players])).map(([l, v]) => ({ label: l, n: v })), null))));
    return climb.concat(out);
  }

  /* The ladder, first on the page once there is any: rung by rung, then how
     far each day's climb got, then the shop and Live weave. */
  function climbCards(d) {
    const rows = d.rungs || [];
    if (!rows.length) return [];
    const top = Math.max(...rows.map((r) => r.lv));
    const n = (lv, res) => (rows.find((r) => r.lv === lv && r.result === res) || {}).n || 0;
    const players = (lv) => ((d.reach || []).find((r) => r.lv === lv) || {}).players || 0;
    const rungTable = table(["Rung", "Reached", "Solved", "Failed", "Left"],
      Array.from({ length: top }, (_, i) => i + 1).map((lv) => {
        const tot = n(lv, "solved") + n(lv, "failed") + n(lv, "left");
        return [rungName(lv), int(players(lv)), share(n(lv, "solved"), tot), share(n(lv, "failed"), tot), share(n(lv, "left"), tot)];
      }));
    const reached = d.reached || [], climbs = sumBy(reached, (r) => r.n);
    const ev = (name) => sumBy(pick(d.climb || [], name, ""), (r) => r.events);
    return [
      card("The climb, rung by rung", h("div", { class: "small", text: "Every day's own climb in the range chosen above, added together; the Archive's are left out. Reached: players with a result on that rung. Solved, failed and left: the last word on each rung touched." }), rungTable),
      h("div", { class: "grid2" },
        card("Level reached, per climb", h("div", { class: "small", text: "One climb per player per day, over the range chosen above." }), hbars(Array.from({ length: 11 }, (_, lv) => ({ label: lv === 10 ? "10+" : String(lv), n: (reached.find((r) => r.lv === lv) || {}).n || 0 })), climbs || null)),
        card("Climbs ended, the shop and Live weave", hbars([["Climbs ended on a lost rung", ev("climb_ended")], ["Shop opened", ev("shop_opened")],
          ["Live weave switched", ev("live_weave_toggled")], ["Panels closed by a tap outside", ev("panel_closed")]].map(([l, v]) => ({ label: l, n: v })), null))),
    ];
  }

  PAGES.money = (d) => {
    const k = d.k;
    const rev = k.rev || 0, ads = k.ads || 0;
    const out = [tiles([["Purchases (verified)", money(rev)], ["Adverts", money(ads)],
      ["Per player-day", k.playerDays ? ((rev + ads) / 1e6 / k.playerDays).toFixed(4) + " €" : "–", "ARPDAU"],
      ["Payers", share(k.payers, k.players), "of players in the range"]])];
    const places = [...new Set(d.offers.map((r) => r.value))];
    const s = (name, p) => int(sumBy(pick(d.offers, name, p), (r) => r.events));
    /* Loom splits by placement; the other games by product or offer card (the API's offerFunnel). */
    out.push(card("The offer, by placement or product", places.length
      ? table(["Placement or product", "Shown", "Dismissed", "Purchase started", "Completed"],
              places.map((p) => [p, s("offer_shown", p), s("offer_dismissed", p), s("purchase_started", p), s("purchase_completed", p)]))
      : empty()));
    const rp = [...new Set(d.rewarded.map((r) => r.value))];
    const rs = (name, p) => int(sumBy(pick(d.rewarded, name, p), (r) => r.events));
    const rewardedTable = rp.length
      ? table(["Placement", "Offered", "Started", "Completed"],
              rp.map((p) => [p, rs("rewarded_ad_offered", p), rs("rewarded_ad_started", p), rs("rewarded_ad_completed", p)]))
      : empty();
    out.push(h("div", { class: "grid2" },
      card("Rewarded adverts, by placement", rewardedTable,
        h("div", { class: "small", text: "Interstitials shown: " + int(sumBy(d.inter, (r) => r.events)) })),
      card("Why purchases failed", hbars(d.failed.map((r) => ({ label: r.value, n: r.events })), null))));
    out.push(card("Purchases, day by day", d.revenue.length
      ? table(["Day", "Product", "Count", "Amount", "Google signed"],
              d.revenue.map((r) => [dayLabel(r.day), r.sku, int(r.n),
                r.micros ? (r.micros / 1e6).toFixed(2) + " " + (r.currency || "") : null, r.verified ? "yes" : "no"]))
      : empty("No purchases in this range.")));
    return out;
  };

  PAGES.health = (d) => {
    const it = d.intake;
    const today = it.find((r) => r.day === d.today) || { batches: 0, kept: 0, refused: 0 };
    const n = d.nightly;
    const out = [tiles([
      ["Batches today", int(today.batches), "this game's; all games together: " + int(d.allToday || 0) + " of the free 100,000 a day"],
      ["Events refused", int(sumBy(it, (r) => r.refused)), "since " + dayLabel(d.since)],
      ["Waited offline over an hour", share(d.delay.late, d.delay.n), "average wait " + dur(d.delay.avg)],
      ["Last summary", n ? dayLabel(Math.floor((Date.parse(n.at) - DAY0) / 86400000)) + ", " + n.at.slice(11, 16) + " UTC" : "not yet", n ? "rebuilt from " + dayLabel(n.from) + ", " + n.ms + " ms" : "press Refresh now"],
    ])];
    out.push(card("Script errors, since " + dayLabel(d.since), d.errors.length
      ? table(["Version", "Kind", "Line:column", "Where", "Count"],
              d.errors.map((e) => [e.vc, e.kind, (e.line || 0) + ":" + (e.col || 0), e.place, int(e.n)]))
      : empty("No script errors.")));
    out.push(h("div", { class: "grid3" },
      card("Versions, last 7 days", hbars(d.versions.map((r) => ({ label: r.vc ? "Version " + r.vc : "Unknown", n: r.n })), sumBy(d.versions, (r) => r.n) || null)),
      card("Consent answers", hbars(d.consent.map((r) => ({ label: r.value, n: r.players })), null)),
      card("Logins (every game) and deletions (this game)", hbars([["Logins, last day", (d.logins && d.logins.ok) || 0], ["Failed logins, last day", (d.logins && d.logins.failed) || 0],
        ["Players' deletion requests", d.deleted]].map(([l, v]) => ({ label: l, n: v })), null))));
    const known = d.known || [];
    out.push(card("Known phones", known.length
      ? table(["Install", "Phone", "Counted as", "Version", "First seen", "Last seen"],
              known.map((k) => [k.id, k.model || "unknown", k.own === 1 ? "yours: out unless My phones" + (k.tag ? " (" + k.tag + ")" : "")
                : (k.tag || "tagged") + ": a player", k.vc || "–", dayLabel(Math.floor((k.first - DAY0) / 86400000)), ago(new Date(k.last).toISOString())]))
      : empty("No phone of yours or tagged one has played this game.")));
    return out;
  };

  /* ---------- the frame ---------- */
  /* Dates for the custom range travel as day numbers, the way the server counts. */
  /* ---------- Today: every game at once, the page a phone opens on ---------- */
  const adMoney = (v) => (v < 0.01 ? v.toFixed(4) : v.toFixed(2));
  PAGES.today = (d) => {
    const T = todayDay();
    const out = (d.adsNow && d.adsNow.campaigns.length ? [adsCard(d.adsNow, d.adsLast)] : [])
      .concat(d.campaigns.map((k) => campaignCard(k, d.adsLast)));
    const games = d.games.slice().sort((a, b) => (b.today - a.today) || (b.yesterday - a.yesterday) || ((b.last || 0) - (a.last || 0)));
    for (const g of games) {
      const stale = !g.last || d.now - g.last > 6 * 3600000;
      const open = h("a", { class: "btn", href: "#overview", text: "Open" });
      open.addEventListener("click", () => { state.game = g.game; store.set("game", g.game); document.getElementById("game").value = g.game; });
      const sold = g.purchases.reduce((a, p) => a + p.n, 0);
      const takings = g.purchases.map((p) => (p.micros / 1e6).toFixed(2) + " " + p.currency)
        .concat(g.ads.map((a) => "ads " + adMoney(a.value) + " " + a.currency)).join(" · ");
      out.push(h("section", { class: "card gcard" },
        h("div", { class: "ghead" },
          h("div", null, h("h2", { text: NAMES[g.game] || g.game }),
            h("div", { class: "small live" + (stale ? " stale" : ""), text: g.last ? "last data " + ago(new Date(g.last).toISOString()) : "no data yet" })),
          open),
        tiles([
          ["Players today", int(g.today), int(g.yesterday) + " yesterday"],
          ["New today", int(g.newToday), g.newCampaign !== null ? int(g.newCampaign) + " from campaign countries"
            : g.newPaid ? int(g.newPaid) + " from Google Ads" : ""],
          ["Day-one return", share(g.d1.r, g.d1.n), "started " + dayLabel(T - 8) + "–" + dayLabel(T - 2)],
          ["Purchases today", int(sold), takings || "no adverts paid yet"],
        ])));
    }
    out.push(h("p", { class: "small", text: "Players only: release builds, without Google's test phones" +
      (state.mine ? ", with your own phones (My phones is on)" : " or your own phones") + ". Players and new players are live; " +
      "day-one return comes from the summaries. Pull down to reload." }));
    return out;
  };

  const cur = (micros, code) => (micros / 1e6).toFixed(2) + (code && code !== "EUR" ? " " + code : " €");
  const per = (micros, n, code) => (n > 0 ? cur(micros / n, code) : "–");
  function campaignCard(k, adsLast) {
    const withAds = k.games.filter((g) => g.ads);
    const code = (withAds[0] && withAds[0].ads.currency) || "EUR";
    const spent = sumBy(withAds, (g) => g.ads.cost), today = sumBy(withAds, (g) => g.ads.today);
    const installs = sumBy(withAds, (g) => g.ads.installs);
    const players = sumBy(k.games, (g) => g.campaign.n);
    const back = sumBy(k.games, (g) => g.campaign.d1r), backOf = sumBy(k.games, (g) => g.campaign.d1n);
    const budget = (k.budgetEur || 0) * 1e6;
    const used = budget ? Math.max(0, Math.min(1, spent / budget)) : 0;
    const rows = k.games.map((g) => [NAMES[g.game] || g.game, g.ads ? cur(g.ads.cost, code) : "–",
      g.ads ? int(g.ads.installs) : "–", int(g.campaign.n), int(g.other.n), share(g.campaign.d1r, g.campaign.d1n)]);
    const synced = adsLast ? "Google Ads figures " + ago(new Date(adsLast.at).toISOString()) : "No Google Ads figures yet: they arrive once the script in Google Ads runs";
    return h("section", { class: "card" },
      h("div", { class: "ghead" }, h("div", null, h("h2", { text: k.name }),
        h("div", { class: "small", text: "Day " + Math.min(k.day, k.days) + " of " + k.days + " · judged on " + dayLabel(k.review) }))),
      tiles([
        ["Spent", cur(spent, code), (budget ? "of " + cur(budget, code) : "") + (today ? " · " + cur(today, code) + " today" : "")],
        ["Downloads, Google", int(installs), "cost per download " + per(spent, installs, code)],
        ["Players, VA", int(players), "from campaign countries · " + per(spent, players, code) + " each"],
        ["Back next day", share(back, backOf), "cost per player back " + per(spent, back, code)],
      ]),
      meter(used, budget ? cur(spent, code) + " spent of a " + cur(budget, code) + " budget, " + cur(Math.max(0, budget - spent), code) + " left"
        : cur(spent, code) + " spent; no budget set"),
      table(["Since " + dayLabel(k.start), "Spent", "Downloads", "Players", "Elsewhere", "Back next day"], rows),
      ...withAds.filter((g) => g.ads.actions && g.ads.actions.length).map((g) =>
        h("p", { class: "small", style: { margin: 0 }, text: (NAMES[g.game] || g.game) + ", as Google counts it: " +
          g.ads.actions.map((a) => actionLabel(a) + " " + int(a.n)).join(" · ") })),
      h("p", { class: "small", style: { margin: 0 }, text: k.note }),
      h("p", { class: "small", style: { margin: 0 }, text: synced + ". Downloads are Google's count, made when the download from Play" +
        " finishes, whether or not the game is ever opened; players are VA's, who opened it: a new player from " +
        k.countries.join(", ") + " since " + dayLabel(k.start) + " counts as the campaign's." }));
  }

  /* ---------- Google Ads as it stands (Sr. Orra, 12 December 2026: "dynamic, to see which campaigns
     are active") ----------
     Every campaign in the account: on, paused or ended, its budget and target, its end date, its
     spend today, and its run - from when it was last switched on to now, its pause or its end
     (13 December 2026) - with the spend, the conversions it bids on (Firebase first opens) and the
     paid players VA counted for its game in that run. The list comes from Google Ads every hour and
     after every change the studio's tool makes; the spend comes from the hourly script. */
  const ADS_ORDER = { on: 0, ended: 1, paused: 2 };
  /* 'YYYY-MM-DD HH:MM:SS' in the account's time (Madrid) as "18 Dec 23:59". */
  const adsTime = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(t || "");
    return m ? (+m[3]) + " " + MONTHS[+m[2] - 1] + (["2359", "0000"].includes(m[4] + m[5]) ? "" : " " + m[4] + ":" + m[5]) : ""; };
  const adsDay = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t || ""); return m ? (+m[3]) + " " + MONTHS[+m[2] - 1] + " " + m[1] : ""; };
  function adsState(k) {
    const google = k.primary && !["ELIGIBLE", "ENABLED", "PAUSED", "ENDED"].includes(k.primary)
      ? " · " + k.primary.toLowerCase().replace(/_/g, " ") : "";
    const r = k.run;
    if (k.state === "on") return "On" + (r ? " since " + adsTime(r.from) + "," : "") + (k.end ? " to " + adsTime(k.end) : "") + google;
    if (k.state === "ended") return "Ended " + adsTime(k.end) + (r ? " · ran from " + adsTime(r.from) : "");
    if (k.state === "paused") return "Paused" + (r ? " · ran " + adsTime(r.from) + " – " + adsTime(r.to) : "");
    return k.state;
  }
  function adsCard(a, adsLast) {
    const code = (a.campaigns.find((k) => k.currency) || {}).currency || "EUR";
    const list = a.campaigns.slice().sort((x, y) => ((ADS_ORDER[x.state] ?? 3) - (ADS_ORDER[y.state] ?? 3)) ||
      (y.week - x.week) || String(x.name).localeCompare(String(y.name)));
    const rows = list.map((k) => [
      (NAMES[k.game] || k.game || "?") + " · " + k.name, adsState(k),
      k.budget === null ? "–" : cur(k.budget, code) + " a day", k.target === null ? "–" : cur(k.target, code),
      cur(k.today, code), k.run ? cur(k.run.spend, code) : "–", k.run ? int(k.run.conv) : "–",
      k.run && k.run.paid !== null ? int(k.run.paid) : "–", k.run && k.run.paid ? per(k.run.spend, k.run.paid, code) : "–"]);
    const cr = a.credit;
    const left = cr ? Math.max(0, cr.credit_micros - cr.spent_micros) : 0;
    const on = list.filter((k) => k.state === "on");
    const where = on.length ? on.map((k) => (NAMES[k.game] || k.name) + ": " + k.countries.length + " countries" +
      (k.geoType === "PRESENCE" ? ", people in them" : k.geoType ? ", people in them or interested in them" : "")).join(" · ") : "";
    const settings = a.settings ? "Campaign list from " + a.settings.source + " " + ago(new Date(a.settings.at).toISOString()) : "No campaign list yet";
    const spendLine = adsLast ? "spend " + ago(new Date(adsLast.at).toISOString()) : "no spend figures yet";
    return h("section", { class: "card" },
      h("div", { class: "ghead" }, h("div", null, h("h2", { text: "Google Ads" }),
        h("div", { class: "small live" + (a.settings && Date.now() - a.settings.at > 3 * 3600000 ? " stale" : ""),
          text: settings + " · " + spendLine }))),
      tiles([
        ["On now", int(a.on), a.on ? cur(a.daily, code) + " a day together" : "every campaign is off"],
        ["Spent today", cur(a.today, code), "the account's day, Madrid time"],
        ["Last 7 days", cur(a.week, code), int(a.conv) + " conversions, Google"],
        cr ? ["Credit left", cur(left, code), "of " + cur(cr.credit_micros, code) + " · valid to " + adsDay(cr.expires)]
          : ["Paid players, this run", int(sumBy(on, (k) => (k.run && k.run.paid) || 0)), "VA, campaigns on now"],
      ]),
      cr ? meter(Math.max(0, Math.min(1, cr.spent_micros / (cr.credit_micros || 1))),
        cur(cr.spent_micros, code) + " of the " + cur(cr.credit_micros, code) + " credit spent since " + adsDay(cr.counts_from) +
        ", " + cur(left, code) + " left") : null,
      table(["Campaign", "State", "Budget", "Target", "Today", "This run", "Conversions", "Paid players", "Per player"], rows),
      where ? h("p", { class: "small", style: { margin: 0 }, text: "Where the campaigns that are on run: " + where + "." }) : null,
      h("p", { class: "small", style: { margin: 0 }, text: "This run, conversions, paid players and the cost per player count only the " +
        "campaign's current run: from when it was last switched on to now, to its pause or to its end date. " +
        "An \"On\" campaign stops by itself on its end date; a word after it is Google's own state, such as learning or limited. " +
        "Conversions are Google's count of what each campaign bids on: " +
        "a Firebase first open since 11 December 2026; Google reports them hours late. Paid players are VA's: new players of the game " +
        "whose install came from Google Ads and who first opened it during the run, without testers, robots or your phones; someone who " +
        "clicked an advert in an earlier run and opens the game now counts in this one. Spend is the account's own, in Madrid time." }));
  }

  function meter(used, tip) {
    const line = readout("Tap the bar to see the budget.");
    const m = h("div", { class: "meter tap", role: "img", "aria-label": tip }, h("div", { style: { width: (used * 100) + "%" } }));
    m.addEventListener("click", () => pickOne(m.parentElement, m, line, tip));
    return h("div", null, line, m);
  }

  /* A conversion action's name in Google Ads, in a few words: the two the campaigns use are the Play
     download ("Descargas de Loom: … del 2026-10-06T21:04:48") and Firebase's first open. */
  function actionLabel(a) {
    if (/first.?open/i.test(a.action)) return "first opens matched to an ad (Firebase)";
    if (a.category === "DOWNLOAD") return "Play downloads";
    return a.action.replace(/ del \d{4}-\d{2}-\d{2}T[\d:.]+$/, "");
  }

  const isoToDay = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ""); return m ? Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - DAY0) / 86400000) : null; };
  const dayToIso = (d) => new Date(DAY0 + d * 86400000).toISOString().slice(0, 10);
  const todayDay = () => Math.floor((Date.now() - DAY0) / 86400000);
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; };

  const state = { page: "today", game: store.get("game", "loom"), range: store.get("range", "30"), build: store.get("build", "release"),
                  from: store.get("from", ""), to: store.get("to", ""), mine: store.get("mine", "0") === "1" };
  let ticket = 0;

  function summaryLine(sm) {
    const el = document.getElementById("summaryLine");
    if (!sm) { el.textContent = "No summary yet. Press Refresh now to build one."; return; }
    const local = new Date(sm.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    el.textContent = "Figures as of the last summary: " + local + " (" + ago(sm.at) + ", " + (sm.source === "manual" ? "by hand" : "scheduled") +
      "). Rebuilt only when you press Refresh now.";
  }

  async function show() {
    const page = (location.hash || "#today").slice(1);
    state.page = PAGES[page] ? page : "today";
    document.body.dataset.page = state.page;
    document.querySelectorAll("nav .tabs a").forEach((a) => {
      if (a.getAttribute("href") === "#" + state.page) {
        a.setAttribute("aria-current", "page");
        /* On a phone the tabs are one strip: keep the current one in view. */
        if (a.parentElement.scrollWidth > a.parentElement.clientWidth)
          a.parentElement.scrollTo({ left: a.offsetLeft - (a.parentElement.clientWidth - a.offsetWidth) / 2, behavior: "smooth" });
      } else a.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-range]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.range === state.range)));
    document.getElementById("customForm").hidden = state.range !== "custom";
    document.getElementById("title").textContent = TITLES[state.page];
    /* My phones only means something where Players are shown: the Today page, and the release builds. */
    const mb = document.getElementById("mine");
    mb.hidden = !(state.page === "today" || state.build === "release");
    mb.setAttribute("aria-pressed", String(state.mine));
    mb.textContent = "My phones: " + (state.mine ? "in" : "out");
    const box = document.getElementById("page");
    ++ticket;
    /* A view saved on this phone is shown as it is, with no request at all: the figures are
       read from the database only when Sr. Orra asks (Refresh now, or Load for a view never
       saved), because every read counts against D1's free daily limit (13 November 2026). */
    const saved = savedView(viewKey());
    if (saved) { try { render(saved.d, saved.at); return; } catch (e) { /* saved by an older dashboard: ask again */ } }
    document.getElementById("subtitle").textContent = SUBS[state.page] || "";
    document.getElementById("summaryLine").textContent = "Figures are read from the database only when you ask.";
    const btn = h("button", { type: "button", class: "btn btn--primary", text: "Load" });
    btn.addEventListener("click", () => load());
    box.replaceChildren(h("p", { class: "empty" }, "Not saved on this phone yet for this game, range and builds. ", btn));
  }

  function viewParams() {
    const params = { game: state.game, build: state.build };
    if (state.mine) params.mine = "1";
    const f = isoToDay(state.from), t = isoToDay(state.to);
    if (state.range === "custom" && f !== null && t !== null) { params.from = f; params.to = t; }
    else params.range = state.range === "custom" ? "30" : state.range;
    return params;
  }
  /* Today shows every game at once and depends on My phones alone, so it is saved once, whatever
     game, range and builds are chosen for the other tabs (13 December 2026: it was saved under those
     choices, so choosing another game brought back an older Today, or none). */
  const viewKey = (page) => ((page || state.page) === "today" ? "today?" + (state.mine ? "mine=1" : "")
    : (page || state.page) + "?" + new URLSearchParams(viewParams()));
  /* A saved view; for Today, also one saved before that change under any game, range and builds,
     the newest with the same My phones. */
  function savedView(key) {
    const v = views.get(key);
    if (v || !key.startsWith("today?")) return v;
    let best = null;
    for (const k of views.keys()) {
      if (!k.startsWith(views.P + "today?")) continue;
      if ((new URLSearchParams(k.slice(views.P.length + 6)).get("mine") === "1") !== state.mine) continue;
      const o = views.get(k.slice(views.P.length));
      if (o && (!best || o.at > best.at)) best = o;
    }
    return best;
  }
  /* A game's own tabs: everything but Today, which shows every game at once. */
  const GAME_PAGES = ["overview", "acquisition", "retention", "engagement", "progress", "money", "health"];

  function render(d, at) {
    document.getElementById("subtitle").textContent = state.page === "today" ? SUBS.today
      : SUBS[state.page] + " · " + dayLabel(d.from) + " to " + dayLabel(d.today) + (d.custom ? " (custom)" : "");
    summaryLine(d.summary);
    const when = new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    document.getElementById("summaryLine").textContent += " Saved on this phone " + when + " (" + ago(new Date(at).toISOString()) + ").";
    document.getElementById("page").replaceChildren(
      h("div", { style: { display: "flex", flexDirection: "column", gap: "20px" } }, PAGES[state.page](d)));
  }

  /* Reads one page of the current game, range and builds from the database and saves it on this
     phone. Throws when it could not; "login" when the session has ended. */
  async function fetchView(page) {
    const key = viewKey(page);
    const r = await fetch("/va/api/" + page + "?" + new URLSearchParams(viewParams()), { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (r.status === 401) { location.href = "/va/login"; throw new Error("login"); }
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || d.error || r.status);
    const at = Date.now();
    views.set(key, d, at);
    return { key, d, at };
  }

  /* Reads the current view from the database, saves it on this phone and shows it.
     Returns false when it could not. */
  async function load() {
    const box = document.getElementById("page");
    const mine = ++ticket, key = viewKey();
    box.replaceChildren(h("p", { class: "empty", text: "Loading…" }));
    try {
      const v = await fetchView(state.page);
      if (mine === ticket) render(v.d, v.at);
      return mine === ticket;
    } catch (e) {
      if (mine !== ticket || (e && e.message === "login")) return false;
      const saved = savedView(key);
      if (saved) render(saved.d, saved.at);
      else box.replaceChildren(h("p", { class: "err", text: "Could not load this page: " + (e && e.message || e) }));
      document.getElementById("summaryLine").textContent += " Could not load new figures: " + (e && e.message || e);
      return false;
    }
  }

  /* Every tab of the chosen game, read again and saved on this phone (Sr. Orra, 14 November
     2026: not tab by tab). The tab on screen goes first and is shown as soon as it arrives; the
     others follow together, and any of them that is on screen by the time it arrives is shown
     too. Returns false when the tab on screen could not be read; the line says which others failed. */
  async function loadGame() {
    const btn = document.getElementById("refresh");
    const box = document.getElementById("page");
    const first = state.page, mine = ++ticket;
    const pages = [first].concat(GAME_PAGES.filter((p) => p !== first));
    const failed = [];
    let done = 0;
    box.replaceChildren(h("p", { class: "empty", text: "Loading every tab of " + (NAMES[state.game] || state.game) + "…" }));
    const one = (page) => fetchView(page).then((v) => {
      btn.textContent = "Refreshing " + (++done) + "/" + pages.length + "…";
      if (ticket === mine ? page === first : v.key === viewKey()) render(v.d, v.at);
      return true;
    }, (e) => {
      done++;
      if (e && e.message === "login") throw e;
      failed.push(TITLES[page] + " (" + (e && e.message || e) + ")");
      return false;
    });
    let ok;
    try {
      ok = await one(first);
      /* One tab after another, not all at once: seven tabs in parallel, each several queries
         over the raw batches, were enough to make D1 answer "D1 DB is overloaded". */
      for (const p of pages.slice(1)) await one(p);
    } catch (e) { return false; }
    if (!ok && ticket === mine) {
      const saved = views.get(viewKey(first));
      if (saved) render(saved.d, saved.at);
      else box.replaceChildren(h("p", { class: "err", text: "Could not load this page: " + failed[0] }));
    }
    const line = document.getElementById("summaryLine");
    if (failed.length) line.textContent += " Could not load: " + failed.join(", ") + ".";
    else line.textContent += " All " + pages.length + " tabs of " + (NAMES[state.game] || state.game) + " read again.";
    return ok;
  }

  async function refresh() {
    const btn = document.getElementById("refresh");
    const line = document.getElementById("summaryLine");
    btn.disabled = true; btn.textContent = "Refreshing…";
    try {
      const r = await fetch("/va/api/refresh", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
      if (r.status === 401) { location.href = "/va/login"; return; }
      const d = await r.json().catch(() => ({}));
      /* The figures are read again whatever happened to the summary: a summary that ran a few
         minutes ago, or the day's last one already used, still leaves today's live figures
         worth having. On Today, only Today; inside a game, every tab of that game. */
      if (!(await (state.page === "today" ? load() : loadGame()))) return;
      if (r.ok) line.textContent += " " + d.left_today + " summary rebuilds left today.";
      else if (d.error === "recent") line.textContent += " A summary ran " + ago(d.at) + ", so it was not rebuilt.";
      else if (d.error === "limit") line.textContent += " No summary rebuilds left today (" + d.max + " a day); more tomorrow.";
      else line.textContent += " The summary did not rebuild: " + (d.detail || d.error || r.status);
    } catch (e) {
      line.textContent = "The refresh did not finish: " + (e && e.message || e);
    } finally { btn.disabled = false; btn.textContent = "Refresh now"; }
  }

  /* A phone: pull the page down from the top to load it again, the page itself as well as
     the figures (not the summaries; Refresh now rebuilds those). The whole page, so that the
     VA app, which can keep one page open for days, picks up a new dashboard the same way:
     nothing under /va/ is cached, and the choices are kept in this browser's storage. */
  function pullToReload() {
    const tip = document.getElementById("pull");
    if (!tip || !("ontouchstart" in window)) return;
    let y0 = null, ready = false;
    addEventListener("touchstart", (e) => { y0 = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null; ready = false; }, { passive: true });
    addEventListener("touchmove", (e) => {
      if (y0 === null) return;
      const dy = e.touches[0].clientY - y0;
      if (dy <= 10 || window.scrollY > 0) { tip.classList.remove("on", "go"); ready = false; return; }
      ready = dy > 90;
      tip.textContent = ready ? "Release to reload" : "Pull to reload";
      tip.classList.add("on"); tip.classList.toggle("go", ready);
    }, { passive: true });
    addEventListener("touchend", () => {
      if (y0 !== null && ready) { tip.textContent = "Reloading…"; location.reload(); }
      else tip.classList.remove("on", "go");
      y0 = null; ready = false;
    }, { passive: true });
  }

  /* Swipe left or right to go to the next or the previous tab, as a phone's own apps do.
     Not a swipe that is mostly up or down, and not one that scrolled something sideways (a
     wide table, the tab strip): that one is for the thing it scrolled, until it is at its end. */
  function swipeTabs() {
    if (!("ontouchstart" in window)) return;
    const order = [...document.querySelectorAll("nav .tabs a")].map((a) => a.getAttribute("href").slice(1));
    const sideways = (el) => {
      for (; el && el !== document.body; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 2) {
          const ox = getComputedStyle(el).overflowX;
          if (ox === "auto" || ox === "scroll") return el;
        }
      }
      return null;
    };
    let x0 = null, y0 = 0, t0 = 0, sc = null, sl0 = 0;
    addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { x0 = null; return; }
      const t = e.touches[0];
      x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
      sc = sideways(e.target); sl0 = sc ? sc.scrollLeft : 0;
    }, { passive: true });
    addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0, ms = Date.now() - t0;
      x0 = null;
      if (Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy) || ms > 800) return;
      if (sc) {
        if (Math.abs(sc.scrollLeft - sl0) > 2) return;
        const atStart = sc.scrollLeft <= 1, atEnd = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 1;
        if ((dx > 0 && !atStart) || (dx < 0 && !atEnd)) return;
      }
      const i = order.indexOf(state.page), j = i + (dx < 0 ? 1 : -1);
      if (i < 0 || j < 0 || j >= order.length) return;
      const box = document.getElementById("page");
      box.classList.remove("slide-next", "slide-prev"); void box.offsetWidth;
      box.classList.add(dx < 0 ? "slide-next" : "slide-prev");
      location.hash = "#" + order[j];
    }, { passive: true });
  }

  function start() {
    const g = document.getElementById("game"), b = document.getElementById("build");
    const fi = document.getElementById("from"), ti = document.getElementById("to"), note = document.getElementById("customNote");
    g.value = state.game; b.value = state.build;
    const max = dayToIso(todayDay());
    fi.max = max; ti.max = max; fi.min = dayToIso(0); ti.min = dayToIso(0);
    fi.value = state.from || dayToIso(todayDay() - 29); ti.value = state.to || max;
    g.addEventListener("change", () => { state.game = g.value; store.set("game", g.value); show(); });
    b.addEventListener("change", () => { state.build = b.value; store.set("build", b.value); show(); });
    document.querySelectorAll("[data-range]").forEach((btn) => btn.addEventListener("click", () => {
      state.range = btn.dataset.range; store.set("range", state.range);
      if (state.range === "custom" && !(state.from && state.to)) { document.getElementById("customForm").hidden = false;
        document.querySelectorAll("[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.range === "custom"))); return; }
      show(); }));
    document.getElementById("customForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = isoToDay(fi.value), t = isoToDay(ti.value);
      if (f === null || t === null || f > t) { note.textContent = "The first day must be on or before the last."; return; }
      if (t - f >= 400) { note.textContent = "At most 400 days."; return; }
      note.textContent = "";
      state.from = fi.value; state.to = ti.value; state.range = "custom";
      store.set("from", state.from); store.set("to", state.to); store.set("range", "custom");
      show();
    });
    document.getElementById("mine").addEventListener("click", () => {
      state.mine = !state.mine; store.set("mine", state.mine ? "1" : "0"); show(); });
    document.getElementById("refresh").addEventListener("click", refresh);
    document.querySelectorAll('form[action="/va/logout"]').forEach((f) => f.addEventListener("submit", () => views.drop(true)));
    addEventListener("hashchange", show);
    pullToReload();
    swipeTabs();
    show();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();

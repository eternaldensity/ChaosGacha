"use strict";
/* Persistent records (localStorage): best run + the small comp-chip track.
 * Death spoils are per-next-run only; comp unlocks are permanent. */
(function (C) {
  const BEST_KEY = "chaosCasinoBest";
  C.getBest = function () {
    try { return JSON.parse(localStorage.getItem(BEST_KEY) || "{}"); }
    catch (e) { return {}; }
  };
  // Returns true if any record fell.
  C.saveBest = function (depth, time, kills) {
    const b = C.getBest();
    let best = false;
    if (depth > (b.depth || 0)) { b.depth = depth; best = true; }
    if (time > (b.time || 0)) { b.time = Math.round(time); best = true; }
    if (kills > (b.kills || 0)) { b.kills = kills; best = true; }
    try { localStorage.setItem(BEST_KEY, JSON.stringify(b)); } catch (e) {}
    return best;
  };

  // ---- comp track --------------------------------------------------------
  // Chips are earned at the end of a run and spent on small permanent
  // unlocks. They widen options (a starter pet, a ticket, insurance) rather
  // than stacking raw power.
  const META_KEY = "chaosCasinoMeta.v1";
  C.META_UNLOCKS = [
    { id: "ticket", label: "Comp ticket", desc: "Start with 1 silver ticket", cost: 3 },
    { id: "parts", label: "Loose parts", desc: "Start with 4 parts", cost: 3 },
    { id: "coins", label: "Marker", desc: "+50 starting coins", cost: 3 },
    { id: "luck", label: "Table coach", desc: "+1 starting LCK", cost: 4 },
    { id: "insurance", label: "Slot insurance", desc: "First slot pull is free", cost: 4 },
    { id: "hp", label: "House doctor", desc: "+1 starting max HP", cost: 5 },
    { id: "pet", label: "Adoption papers", desc: "Start with a familiar", cost: 8 },
  ];
  C.getMeta = function () {
    try {
      const m = JSON.parse(localStorage.getItem(META_KEY) || "{}");
      return { chips: m.chips || 0, unlocked: m.unlocked || {} };
    } catch (e) { return { chips: 0, unlocked: {} }; }
  };
  C.saveMeta = function (m) {
    try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {}
  };
  C.buyMeta = function (id) {
    const u = C.META_UNLOCKS.find(x => x.id === id);
    const M = C.getMeta();
    if (!u || M.unlocked[id] || M.chips < u.cost) return false;
    M.chips -= u.cost;
    M.unlocked[id] = true;
    C.saveMeta(M);
    C.renderComp();
    return true;
  };
  // Banked when a run ends: depth and floors dominate, kills and prizes top up.
  C.grantChips = function () {
    const G = C.G;
    const earned = Math.floor(G.maxDepth || 0) + (G.floor || 1) * 2 +
      Math.floor(G.kills / 4) + Math.floor((G.prizeLog || []).length / 3);
    const M = C.getMeta();
    M.chips += earned;
    C.saveMeta(M);
    return earned;
  };
  // Starter bonuses applied to a fresh player.
  C.applyMeta = function (p) {
    const M = C.getMeta();
    if (M.unlocked.ticket) p.tickets.silver++;
    if (M.unlocked.parts) p.parts += 4;
    if (M.unlocked.coins) p.coins += 50;
    if (M.unlocked.insurance) p.freePull = true;
    if (M.unlocked.hp) C.modStat("END", 2);
    if (M.unlocked.luck) C.modStat("LCK", 1);
    if (M.unlocked.pet) {
      try {
        const res = window.ChaosGacha.roll(C.entries(), null, "familiar",
          0.1, 1.5, 2.5, { hideNsfw: true, hideNoncon: true }, Math.random);
        C.applyFamiliar(res);
      } catch (e) { /* data missing: skip the pet */ }
    }
  };
  // Renders every comp panel on the page (title and death both carry one).
  C.renderComp = function () {
    const M = C.getMeta();
    document.querySelectorAll("[data-comp-chips]").forEach(el => {
      el.textContent = "· " + M.chips + " chips";
    });
    document.querySelectorAll("[data-comp-list]").forEach(box => {
      box.innerHTML = "";
      for (const u of C.META_UNLOCKS) {
        const b = document.createElement("button");
        const have = !!M.unlocked[u.id];
        b.textContent = (have ? "✓ " : "") + u.label +
          (have ? "" : " (" + u.cost + "🏅)");
        b.title = u.desc;
        b.className = "pick";
        b.style.cssText = "font-size:.8rem;min-height:0;padding:4px 8px";
        if (have) b.style.borderColor = "#11d939";
        else if (M.chips < u.cost) b.style.opacity = ".5";
        b.addEventListener("click", () => {
          if (C.buyMeta(u.id)) {
            if (C.audio) C.audio.build();
            C.showCard("Unlocked: " + u.label,
              u.desc + ". Applies from the next run.", "", 2500);
          }
        });
        box.appendChild(b);
      }
    });
  };
})(window.Casino);

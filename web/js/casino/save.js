"use strict";
/* Run save/resume: one active run survives a refresh or a closed tab.
 * The whole interactive state is plain data (G + generated rooms), so it
 * round-trips through localStorage as-is. Overlays, the death screen and
 * the title are transient and never saved. Depends on: config, state. */
(function (C) {
  const KEY = "chaosCasinoRun.v1";

  C.hasSavedRun = function () {
    try { return !!localStorage.getItem(KEY); } catch (e) { return false; }
  };

  C.saveRun = function () {
    const G = C.G;
    // Only stable, interactive states are worth saving: a draft holds live
    // object references, and the death/title/victory screens are transient.
    if (!G || G.title || G.over || G.victory || G.draft) return false;
    try {
      const rooms = [];
      for (const [k, room] of C.rooms) rooms.push([k, room]);
      const payload = {
        v: 1, savedAt: Date.now(),
        dataVersion: (window.CHAOS_DATA && window.CHAOS_DATA.dataVersion) || null,
        G, rooms,
        banked: C.banked || null,
        pendingCurses: C.pendingCurses || [],
      };
      localStorage.setItem(KEY, JSON.stringify(payload));
      return true;
    } catch (e) {
      // Quota or private mode: keep playing, just don't persist.
      return false;
    }
  };

  C.clearSavedRun = function () {
    try { localStorage.removeItem(KEY); } catch (e) {}
  };

  C.loadRun = function () {
    let payload = null;
    try { payload = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    if (!payload || payload.v !== 1 || !payload.G || !payload.G.p ||
        !Array.isArray(payload.G.plan)) {
      C.clearSavedRun();
      return false;
    }
    C.G = payload.G;
    C.G.title = false;
    C.G.victory = false;
    C.G.draft = null;
    C.rooms.clear();
    for (const [k, room] of payload.rooms || []) C.rooms.set(k, room);
    C.banked = payload.banked || null;
    C.pendingCurses = payload.pendingCurses || [];
    C.projs.length = 0; C.floaters.length = 0; C.rings.length = 0;
    C.beams.length = 0; C.delayed.length = 0; C.particles.length = 0;
    if (C.resetInputEdges) C.resetInputEdges();
    C.hideTitle();
    C.hideDeath();
    C.updateHud();
    C.renderCurseList();
    C.renderBest();
    C.showCard("Run restored",
      "Floor " + C.G.floor + " · depth " + C.curRoom().depth + " · " +
      C.fmtTime(C.G.t) + " survived · " + C.G.p.coins + " coins.",
      "Saved " + new Date(payload.savedAt).toLocaleTimeString() + ".", 3000);
    return true;
  };
})(window.Casino);

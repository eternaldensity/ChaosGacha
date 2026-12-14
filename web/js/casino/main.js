"use strict";
/* Boot: input wiring + title screen + first run. Depends on: all modules. */
(function (C) {
  C.audio.ensure();
  addEventListener("keydown", e => {
    C.audio.ensure(); C.audio.resume();
    if (e.key.toLowerCase() === "m" && C.G && !C.G.title) {
      const muted = C.audio.toggle();
      C.showCard(muted ? "🔇 Muted (M)" : "🔊 Sound on (M)", "", "", 1200);
      return;
    }
    if ((e.key === "b" || e.key === "B") && C.G && C.G.over) { C.toggleSummary(); return; }
    if (e.key === "Enter" && C.G && C.G.victory) { C.continueEndless(); return; }
    if (e.key === "Escape") {
      if (C.G && C.G.draft) { C.closeDraft(); return; }
      if (C.G && !C.G.title && !C.G.over && C.togglePause) { C.togglePause(); return; }
    }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    C.keys[e.key.toLowerCase()] = true;
    const k = e.key.toLowerCase();
    if (k === "enter" && C.G && C.G.title) {
      // A saved run is one Enter away; a fresh run would overwrite it.
      if (C.hasSavedRun()) C.loadRun(); else C.startGame();
    }
    else if ((k === "enter" || k === " ") && C.G && C.G.over) {
      if (!C.spinDeath()) { C.resolveDeathRest(); C.newRun(false); }
    }
    else if (k === "r" && C.G && C.G.over) { C.resolveDeathRest(); C.newRun(false); }
    else if (k === "t" && C.G && C.G.over) { C.banked = null; C.pendingCurses = []; C.newRun(false, false); }
  });
  addEventListener("keyup", e => { C.keys[e.key.toLowerCase()] = false; });
  C.ui.canvas.addEventListener("mousedown", e => {
    if (e.button === 2) C.queueWeapon();
    else C.queueAttack();
  });
  C.ui.canvas.addEventListener("contextmenu", e => e.preventDefault());
  C.audio.ensure();
  C.el("againBtn").addEventListener("click", () => { C.audio.ensure(); C.audio.click(); C.resolveDeathRest(); C.newRun(false); });
  C.el("curseBtn").addEventListener("click", () => C.rollCurse());
  C.el("curseNextBtn").addEventListener("click", () => C.rollCurseNext());
  C.ui.freshBtn.addEventListener("click", () => { C.audio.ensure(); C.audio.click(); C.banked = null; C.pendingCurses = []; C.newRun(false, false); });
  C.ui.spinBtn.addEventListener("click", () => { C.audio.ensure(); C.spinDeath(); });
  C.el("summaryBtn").addEventListener("click", () => C.toggleSummary());
  C.ui.sumCopyAll.addEventListener("click", () => C.copyText(C.allEntriesText(), C.ui.sumCopyAll));
  C.ui.sumClose.addEventListener("click", () => C.toggleSummary(false));
  C.ui.startBtn.addEventListener("click", () => { C.audio.ensure(); C.audio.click(); C.startGame(); });
  C.el("resumeBtn").addEventListener("click", () => C.togglePause(false));
  C.el("muteBtn").addEventListener("click", () => { C.audio.toggle(); C.applySettings(); });
  C.el("touchBtn").addEventListener("click", () => {
    const cur = C.getSettings().touch;
    C.setSetting("touch", cur === "auto" ? "on" : cur === "on" ? "off" : "auto");
  });
  C.el("shakeBtn").addEventListener("click", () =>
    C.setSetting("shake", !C.getSettings().shake));
  C.el("abandonBtn").addEventListener("click", () => {
    C.togglePause(false);
    if (C.clearSavedRun) C.clearSavedRun();
    C.newRun(true);
  });
  C.ui.victoryContinue.addEventListener("click", () => { C.audio.click(); C.continueEndless(); });
  const contBtn = C.el("continueBtn");
  if (contBtn && C.hasSavedRun()) {
    contBtn.style.display = "block";
    contBtn.addEventListener("click", () => { C.audio.ensure(); C.audio.click(); C.loadRun(); });
  }
  // Persist on the way out (tab close, refresh, backgrounding).
  addEventListener("beforeunload", () => { if (C.saveRun) C.saveRun(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && C.saveRun) C.saveRun();
  });
  C.ui.victoryRetire.addEventListener("click", () => { C.audio.click(); C.retireRun(); });

  // Test/debug hook (same idea as the tree app's __treeDebug): lets the
  // jsdom suite drive the real loop without a browser.
  window.__casinoDebug = {
    C, G: () => C.G,
    newRun: title => C.newRun(title),
    update: dt => C.update(dt),
    room: (x, y) => C.getRoom(x, y),
    hold: (k, down) => { C.keys[k] = !!down; },
    tap: k => {
      C.keys[k] = true; C.update(1 / 60);
      C.keys[k] = false; C.update(1 / 60);
    },
    elevator: () => C.takeElevator(),
  };

  C.setupTouch();
  C.newRun(true);
  C.renderComp();
  requestAnimationFrame(C.frame);
})(window.Casino);

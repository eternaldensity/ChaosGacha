"use strict";
/* Touch controls + persisted display settings. A virtual stick feeds the
 * same C.keys the keyboard uses; action buttons hold keys down. Depends on:
 * config, dom (all runtime). */
(function (C) {
  const SKEY = "chaosCasinoSettings.v1";

  C.getSettings = function () {
    try {
      return Object.assign({ touch: "auto", shake: true },
        JSON.parse(localStorage.getItem(SKEY) || "{}"));
    } catch (e) { return { touch: "auto", shake: true }; }
  };
  C.setSetting = function (k, v) {
    const s = C.getSettings();
    s[k] = v;
    try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) {}
    C.applySettings();
    return s;
  };
  // "auto" follows the device, "on"/"off" force the touch layer.
  C.touchOn = function () {
    const s = C.getSettings();
    if (s.touch === "on") return true;
    if (s.touch === "off") return false;
    return ("ontouchstart" in window) || (navigator.maxTouchPoints || 0) > 0;
  };
  C.applySettings = function () {
    const layer = C.el("touch");
    if (layer) layer.classList.toggle("hide", !C.touchOn());
    const st = C.getSettings();
    const tb = C.el("touchBtn");
    if (tb) tb.textContent = "📱 Touch controls: " + st.touch;
    const sb = C.el("shakeBtn");
    if (sb) sb.textContent = "🎬 Screen shake: " + (st.shake ? "on" : "off");
    const mb = C.el("muteBtn");
    if (mb) mb.textContent = C.audio.muted ? "🔇 Sound: off" : "🔊 Sound: on";
  };

  // Pause menu: freezes the sim (update returns early) while it is open.
  C.togglePause = function (force) {
    const G = C.G;
    if (!G || G.title || G.over || G.victory || G.draft) return false;
    G.paused = force != null ? force : !G.paused;
    const box = C.el("pause");
    if (box) box.classList.toggle("hide", !G.paused);
    if (G.paused) {
      C.applySettings();
      if (C.saveRun) C.saveRun();
    } else if (C.resetInputEdges) C.resetInputEdges();
    return G.paused;
  };

  C.setupTouch = function () {
    C.touchDir = null;
    const stick = C.el("stick"), knob = C.el("knob");
    if (stick) {
      const R = 40;
      let dragId = null, cx = 0, cy = 0;
      const move = e => {
        let dx = e.clientX - cx, dy = e.clientY - cy;
        const len = Math.hypot(dx, dy);
        if (len > R) { dx *= R / len; dy *= R / len; }
        if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
        C.touchDir = { x: dx / R, y: dy / R };
      };
      stick.addEventListener("pointerdown", e => {
        dragId = e.pointerId;
        const r = stick.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
        if (stick.setPointerCapture && e.pointerId != null) {
          try { stick.setPointerCapture(e.pointerId); } catch (err) {}
        }
        move(e);
        e.preventDefault();
      });
      stick.addEventListener("pointermove", e => {
        if (dragId === undefined || e.pointerId !== dragId) return;
        move(e);
      });
      const end = e => {
        if (e.pointerId !== dragId) return;
        dragId = null;
        C.touchDir = null;
        if (knob) knob.style.transform = "";
      };
      stick.addEventListener("pointerup", end);
      stick.addEventListener("pointercancel", end);
      stick.addEventListener("pointerleave", end);
    }
    for (const b of document.querySelectorAll("#tbuttons button")) {
      const key = b.dataset.key;
      const on = e => { C.keys[key] = true; b.classList.add("down"); e.preventDefault(); };
      const off = e => { C.keys[key] = false; b.classList.remove("down"); e.preventDefault(); };
      b.addEventListener("pointerdown", on);
      b.addEventListener("pointerup", off);
      b.addEventListener("pointercancel", off);
      b.addEventListener("pointerleave", off);
    }
    C.applySettings();
  };
})(window.Casino);

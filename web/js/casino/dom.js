"use strict";
/* DOM refs + card/title UI. Depends on: config (namespace only). */
(function (C) {
  function el(id) { return document.getElementById(id); }
  C.el = el;

  C.ui = {
    card: el("card"),
    cardTitle: el("cardTitle"),
    cardBody: el("cardBody"),
    cardSub: el("cardSub"),
    deathBox: el("death"),
    deathMachine: el("deathMachine"),
    dmTitle: el("dmTitle"),
    dmReels: [...el("dmReels").querySelectorAll(".dmreel")],
    spinBtn: el("spinBtn"),
    summaryBox: el("summaryBox"),
    sumStats: el("sumStats"),
    sumList: el("sumList"),
    sumCard: el("sumCard"),
    sumCardTitle: el("sumCardTitle"),
    sumCardBody: el("sumCardBody"),
    sumCardSub: el("sumCardSub"),
    sumCopyOne: el("sumCopyOne"),
    sumCopyAll: el("sumCopyAll"),
    sumClose: el("sumClose"),
    dmResults: el("dmResults"),
    dmBanked: el("dmBanked"),
    draftBox: el("draft"),
    draftTitle: el("draftTitle"),
    draftList: el("draftList"),
    deathStats: el("deathStats"),
    deathLegacy: el("deathLegacy"),
    titleBox: el("title"),
    victory: el("victory"),
    victoryTitle: el("victoryTitle"),
    victoryBody: el("victoryBody"),
    victoryContinue: el("victoryContinue"),
    victoryRetire: el("victoryRetire"),
    deathTitle: el("deathTitle"),
    startBtn: el("startBtn"),
    freshBtn: el("freshBtn"),
    canvas: el("game"),
  };
  C.ctx = C.ui.canvas.getContext("2d");
  C.ctx.imageSmoothingEnabled = false;

  C.showCard = function (t, b, s, ms) {
    C.ui.cardTitle.textContent = t;
    C.ui.cardBody.textContent = b || "";
    C.ui.cardSub.textContent = s || "";
    C.ui.card.classList.add("show");
    if (C.G) C.G.cardT = (ms || 3500) / 1000;
  };

  C.hideDeath = function () { C.ui.deathBox.classList.remove("show"); };
  C.showTitle = function () { C.ui.titleBox.classList.remove("hide"); };
  C.hideTitle = function () { C.ui.titleBox.classList.add("hide"); };

  // Big prize reveal for genuinely rare pulls (6+). One at a time; it never
  // blocks play, it just celebrates.
  let revealT = 0;
  C.reveal = function (res, note) {
    const box = C.el("reveal");
    if (!box || !res || (res.rarity || 0) < 6) return;
    if (!box.classList.contains("hide")) return;
    const col = C.rarityColor(res.rarity);
    C.el("revRarity").textContent = C.rarityName(res.rarity) + " " + res.category;
    C.el("revRarity").style.color = col;
    C.el("revName").textContent = res.name;
    C.el("revName").style.color = col;
    C.el("revTags").textContent = (res.tags || []).map(t => "#" + t).join(" ");
    C.el("revNote").textContent = note || "";
    const rb = box.querySelector(".rbox");
    rb.style.borderColor = col;
    rb.style.boxShadow = "0 0 34px " + col + "66";
    box.classList.remove("hide");
    if (C.audio && C.audio.reveal) C.audio.reveal(res.rarity);
    clearTimeout(revealT);
    revealT = setTimeout(() => box.classList.add("hide"), 2600);
  };

  C.floater = function (x, y, txt, color) {
    C.floaters.push({ x, y, txt, color: color || "#fff", t: 1.5 });
  };

  // Flavor snippet: first sentence (or clean word-cut) with ellipsis.
  // Mechanics always lead; flavor follows quoted and short.
  C.flavorShort = function (desc, max) {
    const s = String(desc || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    max = max || 90;
    if (s.length <= max) return s;
    const cut = s.lastIndexOf(". ", max);
    if (cut > 8) return s.slice(0, cut + 1) + " …";
    return s.slice(0, max).replace(/\s+\S*$/, "") + " …";
  };
})(window.Casino);

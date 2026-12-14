"use strict";
/* Advantage-style draft: when slots are full (or via B), pick which power
 * holds each slot instead of silently stashing. Game sim pauses while open.
 * Depends on: config, dom, state, effects (runtime). */
(function (C) {
  function slotLine(ab, i) {
    return "[" + C.SLOT_KEYS[i] + "] " + ab.name + ": " + ab.op +
      (ab.element ? "/" + ab.element : "") +
      (ab.cdLeft > 0 ? " (" + ab.cdLeft.toFixed(0) + "s cd)" : "");
  }

  function abLine(ab) {
    return ab.name + ": " + ab.op +
      (ab.element ? "/" + ab.element : "") + ": " + ab.blurb +
      " (" + (C.manaCostOf ? C.manaCostOf(ab) : (C.MANA_COSTS[ab.op] || 0)) + "⚡)";
  }

  C.openDraft = function (mode) {
    if (C.G.draft) return;
    C.G.draft = mode;
    render();
    C.ui.draftBox.classList.remove("hide");
  };

  C.closeDraft = function () {
    if (!C.G || !C.G.draft) return;
    C.G.draft = null;
    C.ui.draftBox.classList.add("hide");
    if (C.resetInputEdges) C.resetInputEdges();
  };

  // Swap a stashed ability into slot i (attuning: 8s cooldown, Doc rule).
  C.draftSwap = function (slotIdx) {
    const G = C.G, mode = G.draft;
    if (!mode) return;
    const from = mode.kind === "new"
      ? G.p.stash.indexOf(mode.ab)
      : G.p.stash.indexOf(mode.pick);
    const ab = mode.kind === "new" ? mode.ab : mode.pick;
    if (!ab || from < 0) { C.closeDraft(); return; }
    G.p.stash.splice(from, 1);
    const old = G.p.slots[slotIdx];
    G.p.slots[slotIdx] = ab;
    if (old) G.p.stash.push(old);
    ab.cdLeft = Math.max(ab.cdLeft || 0, 8);
    C.showCard("Slotted [" + C.SLOT_KEYS[slotIdx] + "]: " + ab.name,
      ab.blurb + " (attuning 8s).", old ? "Swapped out: " + old.name + " (stashed)." : "", 3000);
    C.closeDraft();
    C.updateHud();
  };

  // Tinker build menu: spend parts on a rig placed in front of you.
  C.buildOptions = function (ab) {
    const p = C.G.p;
    const maxTier = ab.power; // tier id, e.g. "gold"
    const maxIdx = C.tierIdx(maxTier);
    const opts = [];
    for (let i = 0; i <= Math.min(maxIdx, 5); i++) {
      const t = C.TIERS[i];
      opts.push({ kind: "slot", tier: t.id, label: t.label + " Slot Rig",
        cost: (i + 1) * 2, ok: p.parts >= (i + 1) * 2 });
      opts.push({ kind: "gacha", tier: t.id, label: t.label + " Gacha Rig",
        cost: (i + 1) * 2, ok: p.parts >= (i + 1) * 2 });
    }
    opts.push({ kind: "turret", label: "Sentry Turret (60s)", cost: 5, ok: p.parts >= 5 });
    opts.push({ kind: "barricade", label: "Barricade (45s)", cost: 4, ok: p.parts >= 4 });
    return opts;
  };

  C.buildPick = function (idx) {
    const G = C.G, mode = G.draft;
    if (!mode || mode.kind !== "build") return;
    const opt = C.buildOptions(mode.ab)[idx];
    if (!opt || !opt.ok) return;
    const p = G.p;
    p.parts -= opt.cost;
    const room = C.curRoom();
    const px = Math.max(70, Math.min(C.W - 70, p.x + Math.cos(p.facing) * 64));
    const py = Math.max(70, Math.min(C.H - 70, p.y + Math.sin(p.facing) * 64));
    if (opt.kind === "slot" || opt.kind === "gacha") {
      const t = C.tierById(opt.tier);
      room.machines.push({
        id: 900 + room.machines.length, kind: opt.kind, tier: t.id, color: t.color,
        pull: null, hp: 3 + C.tierIdx(t.id), maxHp: 3 + C.tierIdx(t.id), playerMade: true,
        idleSyms: ["◈", "◈", "◈"], lastPrize: null,
        cat: opt.kind === "gacha" ? "random" : null,
        x: px, y: py,
      });
    } else if (opt.kind === "turret") {
      room.placed.push({ kind: "turret", x: px, y: py, t: 60, cd: 0,
        dmg: Math.max(2, Math.round(mode.ab.rarity)) });
    } else if (opt.kind === "barricade") {
      const horiz = Math.abs(Math.cos(p.facing)) <= Math.abs(Math.sin(p.facing));
      const w = horiz ? 110 : 16, h = horiz ? 16 : 110;
      room.tempWalls.push({ x: px - w / 2, y: py - h / 2, w, h, t: 45, barricade: true });
    }
    mode.ab.cdLeft = mode.ab.cd;
    C.floater(px, py - 44, "🔧 " + opt.label, "#ffe066");
    C.closeDraft();
    C.updateHud();
  };

  // Manage mode: choose a stashed ability first, then a slot.
  C.draftPickStash = function (idx) {
    const G = C.G;
    if (!G.draft || G.draft.kind !== "manage") return;
    G.draft.pick = G.p.stash[idx];
    render();
  };

  // Shop purchases: spend coins, apply the offer, mark it sold. The stock
  // itself is rolled when the room is first generated (state.rollShop).
  C.shopBuy = function (i) {
    const G = C.G, mode = G.draft;
    if (!mode || mode.kind !== "shop") return;
    const o = mode.room.shop[i];
    if (!o || o.bought || G.p.coins < o.price) return;
    G.p.coins -= o.price;
    o.bought = true;
    const p = G.p, at = (txt, col) => C.floater(p.x, p.y - 24, txt, col);
    if (o.kind === "heal") {
      p.hp = Math.min(p.maxHp, p.hp + 2); at("+2 HP", "#11d939");
    } else if (o.kind === "ticket") {
      p.tickets[o.arg] = (p.tickets[o.arg] || 0) + 1; at("+1 🎟 " + o.arg, "#aed1d1");
    } else if (o.kind === "end") {
      C.modStat("END", 2);
    } else if (o.kind === "stat") {
      C.modStat(o.arg, 1);
    } else if (o.kind === "parts") {
      p.parts += 6; at("+6 🧩", "#ffe066");
    } else if (o.kind === "consumable") {
      const kinds = ["bomb", "potion", "decoy"];
      const k = kinds[Math.floor(Math.random() * kinds.length)];
      C.satAdd(k, 2 + G.floor); at(k + " stocked", "#ffe066");
    } else if (o.kind === "survey") {
      p.surveyT = Math.max(p.surveyT || 0, 60); at("doors tagged 60s", "#7df9ff");
    } else if (o.kind === "bribe") {
      G.threat = Math.max(0, G.threat - 1); at("Threat -1", "#11d939");
    } else if (o.kind === "pet") {
      try {
        const res = window.ChaosGacha.roll(C.entries(), null, "familiar",
          Math.max(0.1, G.floor * 0.8), G.floor + 1, G.floor + 2,
          { hideNsfw: true, hideNoncon: true }, Math.random);
        C.applyFamiliar(res);
      } catch (e) { C.modStat("CHA", 2); }
    }
    C.audio.build();
    C.updateHud();
    render();
  };

  // ---- blackjack table ---------------------------------------------------
  // Real 21 in the draft overlay: deal 25, hit, stand, or double down. The
  // stake is taken on the deal and paid back with winnings on a win.
  const BJ_BET = 25;
  const BJ_RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const BJ_SUITS = ["♠", "♥", "♦", "♣"];
  function bjCard() {
    return { rank: BJ_RANKS[Math.floor(Math.random() * BJ_RANKS.length)],
      suit: BJ_SUITS[Math.floor(Math.random() * BJ_SUITS.length)] };
  }
  function bjVal(rank) {
    return rank === "A" ? 11 : rank === "J" || rank === "Q" || rank === "K"
      ? 10 : Number(rank);
  }
  function bjTotal(cards) {
    let total = cards.reduce((n, c) => n + bjVal(c.rank), 0);
    let aces = cards.filter(c => c.rank === "A").length;
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return total;
  }
  const bjText = cards => cards.map(c => c.rank + c.suit).join(" ");
  C.bjTotal = bjTotal; // exposed for tests

  C.bjDeal = function (mode) {
    const G = C.G, bj = mode.bj;
    if (G.p.coins < BJ_BET) return;
    G.p.coins -= BJ_BET;
    bj.stake = BJ_BET;
    bj.player = [bjCard(), bjCard()];
    bj.dealer = [bjCard(), bjCard()];
    bj.result = "";
    bj.phase = "play";
    const pt = bjTotal(bj.player), dt = bjTotal(bj.dealer);
    if (pt === 21 || dt === 21) {
      bj.phase = "done";
      if (pt === 21 && dt === 21) {
        G.p.coins += BJ_BET; bj.result = "Both blackjack: push.";
      } else if (pt === 21) {
        const win = Math.round(BJ_BET * 2.5);
        G.p.coins += win;
        bj.result = "Blackjack! +" + (win - BJ_BET) + "🪙";
        if (C.audio.jackpot) C.audio.jackpot();
      } else {
        bj.result = "Dealer blackjack. -" + BJ_BET + "🪙";
      }
    }
    C.audio.click();
    C.updateHud();
    render();
  };

  // Draws the dealer out and settles the hand against bj.stake.
  C.bjFinish = function (mode, busted) {
    const G = C.G, bj = mode.bj;
    bj.phase = "done";
    const pt = bjTotal(bj.player);
    if (!busted) while (bjTotal(bj.dealer) < 17) bj.dealer.push(bjCard());
    const dt = bjTotal(bj.dealer);
    if (busted) {
      bj.result = "Bust. -" + bj.stake + "🪙";
    } else if (dt > 21 || pt > dt) {
      const win = bj.stake * 2;
      G.p.coins += win;
      bj.result = (dt > 21 ? "Dealer busts" : "You win") + ": +" + (win - bj.stake) + "🪙";
      C.audio.coins();
    } else if (pt === dt) {
      G.p.coins += bj.stake;
      bj.result = "Push: bet returned.";
    } else {
      bj.result = "Dealer wins. -" + bj.stake + "🪙";
    }
    C.updateHud();
    render();
  };

  C.bjHit = function (mode) {
    const bj = mode.bj;
    if (bj.phase !== "play") return;
    bj.player.push(bjCard());
    if (bjTotal(bj.player) > 21) C.bjFinish(mode, true);
    else render();
  };
  C.bjStand = function (mode) {
    if (mode.bj.phase !== "play") return;
    C.bjFinish(mode, false);
  };
  C.bjDouble = function (mode) {
    const G = C.G, bj = mode.bj;
    if (bj.phase !== "play" || bj.player.length !== 2 || G.p.coins < BJ_BET) return;
    G.p.coins -= BJ_BET;
    bj.stake += BJ_BET;
    bj.player.push(bjCard());
    if (bjTotal(bj.player) > 21) C.bjFinish(mode, true);
    else C.bjFinish(mode, false);
  };

  // Ticket exchange: 3 of a tier merge upward, 1 splits into 3 below.
  C.exchangeTicket = function (i, dir) {
    const p = C.G.p, t = C.TIERS[i];
    if (!t) return;
    if (dir > 0) {
      const up = C.TIERS[i + 1];
      if (!up || (p.tickets[t.id] || 0) < 3) return;
      p.tickets[t.id] -= 3;
      p.tickets[up.id] = (p.tickets[up.id] || 0) + 1;
      C.floater(p.x, p.y - 24, "3× " + t.label + " → " + up.label, up.color);
    } else {
      const dn = C.TIERS[i - 1];
      if (!dn || (p.tickets[t.id] || 0) < 1) return;
      p.tickets[t.id] -= 1;
      p.tickets[dn.id] = (p.tickets[dn.id] || 0) + 3;
      C.floater(p.x, p.y - 24, t.label + " → 3× " + dn.label, dn.color);
    }
    C.audio.click();
    C.updateHud();
    render();
  };

  function render() {
    const G = C.G, mode = G.draft;
    const box = C.ui.draftList;
    box.innerHTML = "";
    const el = (tag, txt, cls) => {
      const d = document.createElement(tag);
      if (txt) d.textContent = txt;
      if (cls) d.className = cls;
      return d;
    };
    if (mode.kind === "blackjack") {
      const bj = mode.bj, pp = C.G.p;
      box.appendChild(el("p", "🃏 Blackjack · bet " + BJ_BET + "🪙 · you have " +
        pp.coins + "🪙 · dealer stands on 17", "small"));
      const line = (who, cards, hideHole) => {
        const shown = hideHole ? cards.slice(0, 1) : cards;
        const total = hideHole
          ? bjTotal(shown) + " + ?" : String(bjTotal(cards));
        return el("p", who + ": " + bjText(shown) +
          (hideHole && cards.length > 1 ? " 🂠" : "") + "  (" + total + ")");
      };
      if (bj.dealer.length) {
        box.appendChild(line("Dealer", bj.dealer, bj.phase === "play"));
        box.appendChild(line("You", bj.player, false));
      }
      if (bj.result) box.appendChild(el("p", bj.result));
      const shop = (label, fn, disabled) => {
        const b = el("button", label, "draftBtn" + (disabled ? " dim" : ""));
        if (!disabled) b.addEventListener("click", fn);
        box.appendChild(b);
      };
      if (bj.phase === "bet") {
        shop("Deal " + BJ_BET + "🪙", () => C.bjDeal(mode), pp.coins < BJ_BET);
      } else if (bj.phase === "play") {
        shop("Hit", () => C.bjHit(mode), false);
        shop("Stand", () => C.bjStand(mode), false);
        shop("Double (" + BJ_BET * 2 + "🪙)", () => C.bjDouble(mode),
          bj.player.length !== 2 || pp.coins < BJ_BET);
      } else {
        shop("Deal again (" + BJ_BET + "🪙)", () => C.bjDeal(mode), pp.coins < BJ_BET);
      }
      if (bj.phase !== "play") {
        const leave = el("button", "Leave the table", "draftBtn dim");
        leave.addEventListener("click", () => C.closeDraft());
        box.appendChild(leave);
      }
    } else if (mode.kind === "event") {
      const ev = mode.room.event;
      box.appendChild(el("h3", ev.title));
      box.appendChild(el("p", ev.text));
      if (mode.result != null) {
        box.appendChild(el("p", mode.result, "small"));
        const done = el("button", "Leave", "draftBtn dim");
        done.addEventListener("click", () => C.closeDraft());
        box.appendChild(done);
      } else {
        for (const ch of ev.choices) {
          const afford = ch.cost == null || C.G.p.coins >= ch.cost;
          const b = el("button", ch.label, "draftBtn" + (afford ? "" : " dim"));
          if (afford) b.addEventListener("click", () => {
            mode.result = ch.apply(C.G) || "";
            ev.used = true;
            C.updateHud();
            render();
          });
          box.appendChild(b);
        }
      }
    } else if (mode.kind === "gachapick") {
      box.appendChild(el("p", "🎲 Advantage: three wheels, keep one. " +
        "Tickets are spent on the pick.", "small"));
      mode.options.forEach((g, i) => {
        const res = g.res;
        const b = el("button", res.name + " · " + C.rarityName(res.rarity) + " " +
          res.category + " (" + res.rarity.toFixed(1) + "): " +
          String(res.description || "").slice(0, 100), "draftBtn");
        b.style.borderColor = C.rarityColor(res.rarity);
        b.addEventListener("click", () => C.pickGacha(mode, i));
        box.appendChild(b);
      });
      const cancel = el("button", "Cancel (keep the tickets)", "draftBtn dim");
      cancel.addEventListener("click", () => C.closeDraft());
      box.appendChild(cancel);
    } else if (mode.kind === "exchange") {
      const pp = C.G.p;
      box.appendChild(el("p",
        "🎟 Ticket exchange: merge 3 of a tier upward, split 1 into 3 below.", "small"));
      C.TIERS.forEach((t, i) => {
        const n = pp.tickets[t.id] || 0;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0";
        const lab = document.createElement("span");
        lab.textContent = t.label + " ×" + n;
        lab.className = "small";
        lab.style.cssText = "min-width:110px;color:" + t.color;
        row.appendChild(lab);
        const mini = (label, fn, disabled) => {
          const b = el("button", label, "draftBtn" + (disabled ? " dim" : ""));
          b.style.cssText = "min-height:0;padding:4px 8px;margin:0;width:auto";
          if (!disabled) b.addEventListener("click", fn);
          row.appendChild(b);
        };
        if (i < C.TIERS.length - 1) mini("↑ merge 3", () => C.exchangeTicket(i, 1), n < 3);
        if (i > 0) mini("↓ split 1", () => C.exchangeTicket(i, -1), n < 1);
        box.appendChild(row);
      });
      const done = el("button", "Done (Esc)", "draftBtn dim");
      done.addEventListener("click", () => C.closeDraft());
      box.appendChild(done);
    } else if (mode.kind === "shop") {
      const room = mode.room;
      box.appendChild(el("p", "🛒 The chip cage. You have " + C.G.p.coins +
        "🪙. Each offer sells once.", "small"));
      room.shop.forEach((o, i) => {
        const afford = !o.bought && C.G.p.coins >= o.price;
        const b = el("button", (o.bought ? "SOLD: " : "Buy ") + o.label + ": " +
          o.desc + (o.bought ? "" : " (" + o.price + "🪙)"),
          "draftBtn" + (afford ? "" : " dim"));
        if (afford) b.addEventListener("click", () => C.shopBuy(i));
        box.appendChild(b);
      });
      const done = el("button", "Leave (Esc)", "draftBtn dim");
      done.addEventListener("click", () => C.closeDraft());
      box.appendChild(done);
    } else if (mode.kind === "build") {
      box.appendChild(el("p", "🔧 " + mode.ab.name + ": parts: " + C.G.p.parts +
        "🧩. Builds up to " + mode.ab.power + ". Placed in front of you."));
      C.buildOptions(mode.ab).forEach((o, i) => {
        const b = el("button", (o.ok ? "Build " : "Need " + o.cost + "🧩: ") +
          o.label + " (" + o.cost + "🧩)", "draftBtn" + (o.ok ? "" : " dim"));
        if (o.ok) b.addEventListener("click", () => C.buildPick(i));
        box.appendChild(b);
      });
      const done = el("button", "Done (Esc)", "draftBtn dim");
      done.addEventListener("click", () => C.closeDraft());
      box.appendChild(done);
    } else if (mode.kind === "new") {
      box.appendChild(el("p", "Slots full! New pull: " + abLine(mode.ab)));
      box.appendChild(el("p", "Take it into a slot (old power stashes), or keep your loadout:", "small"));
      G.p.slots.forEach((s, i) => {
        const b = el("button", "[" + C.SLOT_KEYS[i] + "] " + abLine(mode.ab) +
          "  ⇄  " + abLine(s), "draftBtn");
        b.addEventListener("click", () => C.draftSwap(i));
        box.appendChild(b);
      });
      const keep = el("button", "Keep loadout (stash " + mode.ab.name + ")", "draftBtn dim");
      keep.addEventListener("click", () => C.closeDraft());
      box.appendChild(keep);
    } else {
      if (!G.p.stash.length) {
        box.appendChild(el("p", "Stash is empty. New powers land here when slots are full."));
      } else {
        box.appendChild(el("p", "1) pick a stashed power" +
          (mode.pick ? ": " + mode.pick.name + ": 2) pick a slot:" : ""), "small"));
        G.p.stash.forEach((s, i) => {
          const b = el("button", (mode.pick === s ? "▶ " : "") + abLine(s),
            "draftBtn" + (mode.pick === s ? " sel" : ""));
          b.addEventListener("click", () => C.draftPickStash(i));
          box.appendChild(b);
        });
        if (mode.pick) {
          G.p.slots.forEach((s, i) => {
            const b = el("button", "[" + C.SLOT_KEYS[i] + "] " + abLine(mode.pick) +
              "  ⇄  " + abLine(s), "draftBtn");
            b.addEventListener("click", () => C.draftSwap(i));
            box.appendChild(b);
          });
        }
      }
      const done = el("button", "Done (Esc)", "draftBtn dim");
      done.addEventListener("click", () => C.closeDraft());
      box.appendChild(done);
    }
    C.ui.draftTitle.textContent = mode.kind === "shop" ? "🛒 Chip cage"
      : mode.kind === "blackjack" ? "🃏 Blackjack"
      : mode.kind === "event" ? "🔮 Back room"
      : mode.kind === "gachapick" ? "🎲 Advantage: pick one"
      : mode.kind === "exchange" ? "🎟 Ticket exchange"
      : mode.kind === "build" ? "🔧 Tinker bench"
      : mode.kind === "new" ? "🎰 Slots full: draft!" : "🎒 Stash manager";
  }
})(window.Casino);

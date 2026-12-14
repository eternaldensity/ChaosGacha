"use strict";
/* Pull lifecycle: E starts a machine pull, you walk away, loot drops on the
 * floor when done. Pulls tick even while you kite guards or visit rooms.
 * Depends on: config, dom, state, slots, prizes, hud (all runtime). */
(function (C) {
  C.nearestMachine = function (freeOnly) {
    const room = C.curRoom();
    let best = null, bd = C.INTERACT_R;
    for (const m of room.machines) {
      if (freeOnly && m.pull) continue;
      const d = Math.hypot(m.x - C.G.p.x, m.y - C.G.p.y);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  };

  C.tryStartPull = function () {
    if (C.G.over || C.G.title) return;
    // The elevator pad is the way up, not a machine.
    if (C.tryElevator && C.tryElevator()) return;
    // Shop counters and security consoles are props, not machines.
    if (C.trySpecial && C.trySpecial()) return;
    const m = C.nearestMachine(true);
    if (!m) return;
    const t = C.tierById(m.tier);
    if (m.kind === "slot") {
      const c = C.slotCost(t);
      if (!C.G.p.freePull && C.G.p.coins < c) {
        C.showCard("Not enough coins", t.label + " slot costs " + c + ".", "", 1800);
        return;
      }
      if (C.G.p.freePull) {
        C.G.p.freePull = false;
        C.floater(C.G.p.x, C.G.p.y - 30, "insured pull!", "#11d939");
      } else {
        C.G.p.coins -= c;
      }
      const bet = C.betMult();
      const rm = C.curRoom();
      // Part of every stake feeds the room's jackpot: hot machines pay big.
      rm.jackpot = (rm.jackpot || 0) + Math.round(c * 0.4);
      const pay = C.rollSlotPayout(t);
      if (pay.coins) pay.coins = Math.round(pay.coins * bet);
      const syms = C.symbolsFor(pay);
      const total = C.SYMS.length * C.REEL_H;
      m.pull = {
        t: 0, dur: t.pull * C.pullMul() * (C.G.p.pullMul || 1), pay, syms, fin: null,
        // Stop-the-marker timing game: land in the gold zone to upgrade.
        timing: { pos: Math.random(), dir: 1, speed: 0.55 + Math.random() * 0.2,
          used: false, hit: false },
        // Each reel scrolls a wrapping symbol tape, then lands on its target.
        reels: syms.map((s, i) => ({
          pos: Math.random() * total, vel: 300 + i * 40,
          state: "spin", target: C.SYMS.indexOf(s),
          landFrom: 0, landTo: 0, landT: 0,
        })),
      };
    } else {
      const mode = C.G.p.gachaMode || 0;
      const need = [1, 3, 10][mode] || 1;
      const have = C.G.p.tickets[m.tier] || 0;
      if (have < need) {
        C.showCard("Need " + need + "× " + t.label + " ticket" + (need > 1 ? "s" : ""),
          mode === 1 ? "Advantage rolls 3 and lets you keep one."
            : mode === 2 ? "A ten-pull empties the machine in one burst."
            : "Win them from " + t.label + " slots first (depth " + t.minDepth + "+).",
          "X changes the pull mode.", 2600);
        return;
      }
      // Advantage: show the three wheels, spend the tickets on the pick.
      if (mode === 1) {
        C.openDraft({ kind: "gachapick", options: C.gachaRollMany(m.tier, m.cat, 3), machine: m });
        return;
      }
      C.G.p.tickets[m.tier] -= need;
      const results = mode === 2 ? C.gachaRollMany(m.tier, m.cat, 10)
        : [C.gachaRoll(m.tier, m.cat)];
      m.pull = {
        t: 0, dur: 3.0 * C.pullMul() * (C.G.p.pullMul || 1),
        gacha: results[0], multi: results, fin: null,
        reel: { pos: Math.random() * 280, vel: 300, state: "spin", landT: 0 },
      };
    }
    C.audio.pullStart();
    // Noise: alert nearby guards (unless cloaked). Ghosts run quiet.
    const room = C.curRoom();
    if (!C.G.p.cloakT) {
      room.alert = 5;
      const noise = C.noiseRadius();
      for (const gd of room.guards) {
        if (!gd.pacified && Math.hypot(gd.x - C.G.p.x, gd.y - C.G.p.y) < noise) {
          // They investigate the machine, not you: slip away while they look.
          if (C.alertGuard) C.alertGuard(gd, m.x, m.y);
          else gd.chase = true;
        }
      }
    }
    C.updateHud();
  };

  // Press E again mid-spin to stop the marker in the gold zone: upgrades the
  // payout one step. One attempt per pull; walking away forfeits it.
  C.tryTimeBonus = function () {
    const p = C.G.p;
    let best = null, bd = C.INTERACT_R;
    for (const m of C.curRoom().machines) {
      if (!m.pull || !m.pull.timing || m.pull.timing.used) continue;
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < bd) { bd = d; best = m; }
    }
    if (!best) return false;
    const tm = best.pull.timing;
    tm.used = true;
    tm.hit = tm.pos >= 0.40 && tm.pos <= 0.60;
    C.floater(best.x, best.y - C.MH / 2 - 16,
      tm.hit ? "PERFECT!" : "mistimed", tm.hit ? "#ffe066" : "#8b93a3");
    if (tm.hit) C.audio.jackpot(); else C.audio.dry();
    return true;
  };

  // Advantage pick: tickets are only spent on the chosen wheel, then it
  // drops exactly like a normal pull. Cancelling keeps all three tickets.
  C.pickGacha = function (mode, i) {
    const g = (mode.options || [])[i], m = mode.machine;
    if (!g || !m) return;
    if ((C.G.p.tickets[m.tier] || 0) < 3) return;
    C.G.p.tickets[m.tier] -= 3;
    const room = C.curRoom();
    spawnPickup(room, m, { kind: "prize", res: g.res, tier: m.tier, src: m });
    C.floater(m.x, m.y - 50, "🎲 " + g.res.name.slice(0, 24), C.rarityColor(g.res.rarity));
    C.closeDraft();
    C.updateHud();
  };

  function dropSpot(room, m) {
    const front = m.y < C.H / 2 ? 1 : -1;
    return {
      x: Math.max(60, Math.min(C.W - 60, m.x + (Math.random() * 30 - 15))),
      y: m.y + front * (C.MH / 2 + 18),
    };
  }

  function spawnPickup(room, m, data) {
    const s = dropSpot(room, m);
    room.pickups.push(Object.assign({ x: s.x, y: s.y, bob: Math.random() * 6, age: 0 }, data));
  }

  function completePull(room, m) {
    const pull = m.pull, t = C.tierById(m.tier);
    m.pull = null;
    C.floater(m.x, m.y - C.MH / 2 - 22, "✔ READY", "#ffe066");
    if (m.kind === "slot") m.idleSyms = pull.syms.slice();
    else m.lastPrize = { name: pull.gacha.res.name, rarity: pull.gacha.res.rarity };
    C.G.pulls++;
    if (m.kind === "slot") {
      let pay = pull.pay;
      const at = { x: m.x, y: m.y };
      // Timing hit: coins become a ticket, tickets climb a tier, jackpots double.
      if (pull.timing && pull.timing.hit) {
        const idx = C.tierIdx(t.id);
        if (pay.kind === "coins") pay = { kind: "ticket", ticket: t.id };
        else if (pay.kind === "ticket") {
          pay = { kind: "ticket",
            ticket: C.TIERS[Math.min(C.TIERS.length - 1, idx + 1)].id };
        } else if (pay.kind === "jackpot") {
          pay = Object.assign({}, pay, { coins: pay.coins * 2 });
        } else pay = { kind: "ticket", ticket: t.id };
        C.floater(at.x, at.y - 66, "TIMING BONUS", "#ffe066");
      }
      // The room's pot rides any 7-7-7.
      if (pay.kind === "jackpot") {
        const pot = room.jackpot || 0;
        room.jackpot = 0;
        if (pot) pay = Object.assign({}, pay, { coins: pay.coins + pot });
      }
      if (pay.kind === "jackpot") {
        C.audio.jackpot();
        C.G.flash = 0.45;
        C.spawnP(m.x, m.y - 20, 50,
          { col: ["#f7d40a", "#ffe066", "#ff8c00", "#ffffff"], spd: 260, life: 0.9, size: 3, grav: 300 });
        spawnPickup(room, m, { kind: "coins", amount: pay.coins });
        spawnPickup(room, m, { kind: "ticket", tier: pay.ticket });
        C.floater(at.x, at.y - 50, "JACKPOT 7-7-7!", "#f7d40a");
        C.showCard("JACKPOT 7-7-7! +" + pay.coins + " coins + 1× " + pay.ticket,
          t.label + " slot screams. Every guard heard that. Grab the loot.", "", 3500);
        for (const gd of room.guards) if (!gd.pacified) gd.chase = true;
      } else if (pay.kind === "ticket") {
        spawnPickup(room, m, { kind: "ticket", tier: pay.ticket });
        C.floater(at.x, at.y - 50, "🎟 " + pay.ticket, t.color);
      } else if (pay.kind === "coins") {
        spawnPickup(room, m, { kind: "coins", amount: pay.coins });
        C.floater(at.x, at.y - 50, "+" + pay.coins + " 🪙", "#ffe066");
      } else {
        C.floater(at.x, at.y - 50, "house wins", "#878d96");
      }
    } else {
      const results = pull.multi || [pull.gacha];
      if (results.length === 1) {
        spawnPickup(room, m, { kind: "prize", res: results[0].res, tier: m.tier, src: m });
      } else {
        // Loot burst: fan the prizes out around the machine.
        results.forEach((g, i) => {
          const a = -Math.PI / 2 + (i - (results.length - 1) / 2) * 0.34;
          room.pickups.push({
            kind: "prize", res: g.res, tier: m.tier, src: m, bob: Math.random() * 6, age: 0,
            x: Math.max(60, Math.min(C.W - 60, m.x + Math.cos(a) * (C.MW / 2 + 30))),
            y: Math.max(60, Math.min(C.H - 60, m.y + Math.sin(a) * (C.MH / 2 + 26))),
          });
        });
      }
      C.floater(m.x, m.y - 50, "🎲 " + (results.length > 1
        ? results.length + " prizes!"
        : results[0].res.name.slice(0, 24)), C.rarityColor(results[0].res.rarity));
    }
    C.checkFeats();
    C.updateHud();
  }

  var REEL_LOCKS = [0.55, 0.75, 0.95]; // reels land left-to-right
  var LAND_DUR = 0.34;   // slot reel landing (ease + bounce)
  var GREEL_LAND = 0.45; // gacha reel slow-down

  function easeOutBack(p) {
    var c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  }

  // Scroll one slot reel; when lockNow, ease onto the target symbol.
  // pullT ramps the speed so the spin visibly accelerates like a real reel.
  function tickSlotReel(reel, dt, lockNow, pullT) {
    var H = C.REEL_H, total = C.SYMS.length * H;
    if (reel.state === "locked") return;
    if (reel.state === "spin") {
      reel.pos += reel.vel * Math.min(1, 0.25 + pullT / 0.5) * dt;
      if (!lockNow) return;
      // Land on the next offset at/after pos+90px that centers the target.
      var targetPos = C.pmod(reel.target * H, total);
      reel.landFrom = reel.pos;
      reel.landTo = reel.pos + 90 + C.pmod(targetPos - (reel.pos + 90), total);
      reel.landT = 0;
      reel.state = "land";
      return;
    }
    reel.landT += dt;
    var p = Math.min(1, reel.landT / LAND_DUR);
    reel.pos = reel.landFrom + (reel.landTo - reel.landFrom) * easeOutBack(p);
    if (p >= 1) { reel.state = "locked"; reel.pos = reel.landTo; C.audio.lock(); }
  }

  // Scroll the gacha reel; landing is a slow-down while the winner fades in.
  function tickGachaReel(pull, dt, frac) {
    var reel = pull.reel;
    if (reel.state === "locked") return;
    if (reel.state === "spin") {
      reel.pos += reel.vel * Math.min(1, 0.25 + pull.t / 0.5) * dt;
      if (frac >= 0.8) { reel.state = "land"; reel.landT = 0; }
      return;
    }
    reel.landT += dt;
    var p = Math.min(1, reel.landT / GREEL_LAND);
    reel.vel = 300 * (1 - p) * (1 - p);
    reel.pos += reel.vel * dt;
    if (p >= 1) { reel.state = "locked"; C.audio.lock(); }
  }

  // Animate one machine pull; payout waits for locked reels, then holds briefly.
  function tickMachinePull(room, m, dt) {
    const pull = m.pull;
    if (!pull) return;
    if (pull.fin != null) {
      pull.fin -= dt;
      if (pull.fin <= 0) completePull(room, m);
      return;
    }
    pull.t += dt;
    const frac = Math.min(1, pull.t / pull.dur);
    var settled;
    if (m.kind === "slot") {
      const tm = pull.timing;
      if (tm) {
        tm.pos += tm.dir * tm.speed * dt;
        if (tm.pos >= 1) { tm.pos = 1; tm.dir = -1; }
        if (tm.pos <= 0) { tm.pos = 0; tm.dir = 1; }
      }
      pull.reels.forEach((reel, i) => tickSlotReel(reel, dt, frac >= REEL_LOCKS[i], pull.t));
      settled = pull.reels.every(r => r.state === "locked");
    } else {
      tickGachaReel(pull, dt, frac);
      settled = pull.reel.state === "locked";
    }
    // Pay out once the reels show the result (with a hard cap as fallback).
    if ((pull.t >= pull.dur && settled) || pull.t >= pull.dur + 0.8) pull.fin = 0.42;
  }

  // Tick every known room's pulls so loot is waiting when you circle back.
  C.updatePulls = function (dt) {
    for (const room of C.rooms.values()) {
      for (const m of room.machines) tickMachinePull(room, m, dt);
    }
  };

  C.updatePickups = function (dt) {
    const p = C.G.p, room = C.curRoom();
    for (const pk of room.pickups) { pk.bob += dt; pk.age += dt; }
    const magnet = C.pickupRadius ? C.pickupRadius()
      : (C.PICKUP_R + (C.activeRole("mule") ? 40 : 0));
    for (const pk of [...room.pickups]) {
      if (Math.hypot(pk.x - p.x, pk.y - p.y) > magnet) continue;
      room.pickups.splice(room.pickups.indexOf(pk), 1);
      if (pk.kind === "coins") {
        C.audio.coins();
        C.spawnP(pk.x, pk.y, 3, { col: "#ffe066", spd: 80, life: 0.3, size: 2 });
        p.coins += pk.amount;
        C.floater(p.x, p.y - 24, "+" + pk.amount + " 🪙", "#ffe066");
      } else if (pk.kind === "ticket") {
        C.audio.ticket();
        p.tickets[pk.tier] = (p.tickets[pk.tier] || 0) + 1;
        const t = C.tierById(pk.tier);
        C.floater(p.x, p.y - 24, "+1 🎟 " + pk.tier, t.color);
      } else if (pk.kind === "ammo") {
        C.audio.coins();
        const space = Math.max(0, C.ammoMax() - (p.ammo || 0));
        const take = Math.min(space, pk.amount);
        p.ammo = (p.ammo || 0) + take;
        C.floater(p.x, p.y - 24, "+" + take + " ammo", "#ffd166");
        if (take < pk.amount) {
          pk.amount -= take; // leave the rest on the floor (spliced above)
          room.pickups.push(pk);
          C.updateHud();
          continue;
        }
      } else if (pk.kind === "parts") {
        C.audio.coins();
        p.parts += pk.amount;
        C.floater(p.x, p.y - 24, "+" + pk.amount + " 🧩 parts", "#ffe066");
      } else if (pk.kind === "prize") {
        C.audio.build();
        if (pk.src) pk.src.lastPrize = null; // window back to category
        const res = pk.res;
        const tags = (res.tags || []).slice();
        C.G.prizeLog.push({ name: res.name, rarity: res.rarity, category: res.category,
          source: res.source || "", description: res.description || "", odds: res.odds || 0, tags });
        const note = C.applyPrize(res);
        C.checkTagSets();
        if (C.reveal) C.reveal(res, note);
        const flav = C.flavorShort(res.description);
        C.showCard("[" + C.rarityName(res.rarity) + " " + res.category + "] " + res.name +
          " (" + res.rarity.toFixed(1) + ")" + (tags.length ? " #" + tags.join(" #") : ""),
          note,
          "Ticket: " + pk.tier + " · odds " + (res.odds || 0).toFixed(2) + "%" +
            (flav ? " · “" + flav + "”" : ""), 6000);
      }
      C.updateHud();
    }
  };
})(window.Casino);

"use strict";
// Real-interface test: boots casino.html in jsdom and drives the actual game
// loop through window.__casinoDebug (floors, sealed doors, elevator, pulls).
// Usage: node tools/casino_test.cjs
const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const { JSDOM, VirtualConsole } = require("jsdom");

const REPO = path.resolve(__dirname, "..");
const PORT = 8153;
const BASE = `http://127.0.0.1:${PORT}/`;
let failures = 0;
function ok(name, cond, extra) {
  if (cond) console.log(`ok ${name}`);
  else { failures++; console.log(`FAIL ${name}${extra ? ": " + extra : ""}`); }
}

function startServer() {
  const proc = spawn("python3", ["-m", "http.server", String(PORT)],
    { cwd: path.join(REPO, "web"), stdio: "ignore" });
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 8000;
    (function ping() {
      http.get(BASE + "casino.html", res => { res.resume(); resolve(proc); })
        .on("error", () => {
          if (Date.now() > deadline) reject(new Error("web server did not start"));
          else setTimeout(ping, 150);
        });
    })();
  });
}

function boot(seed) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", e => {
    if (!/getContext/.test(e.message)) errors.push(e.message);
  });
  vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(fs.readFileSync(path.join(REPO, "web", "casino.html"), "utf8"), {
    url: BASE + "casino.html", runScripts: "dangerously", resources: "usable",
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      if (seed) for (const [k, v] of Object.entries(seed)) w.localStorage.setItem(k, v);
      const noop = () => {};
      w.Element.prototype.scrollIntoView = noop;
      const ctx = new Proxy({}, {
        get: (t, k) => (k in t ? t[k] : noop),
        set: (t, k, v) => { t[k] = v; return true; },
      });
      w.HTMLCanvasElement.prototype.getContext = () => ctx;
      w.Path2D = class { constructor() {} moveTo() {} lineTo() {} arc() {} closePath() {} };
      // No live loop in tests: drive C.update by hand.
      w.requestAnimationFrame = () => 0;
    },
  });
  return new Promise(resolve => dom.window.addEventListener("load", () => resolve({ dom, errors })));
}

(async () => {
  const server = await startServer();
  try {
    const { dom, errors } = await boot();
    const w = dom.window, d = w.document, C = w.Casino, dbg = w.__casinoDebug;
    ok("casino: no page errors", errors.length === 0, errors[0]);
    ok("casino: data loaded", (w.CHAOS_DATA && w.CHAOS_DATA.entries || []).length > 4000);
    ok("casino: debug hook exposed", !!dbg && !!C);

    dbg.newRun(false);
    let G = dbg.G();
    ok("casino: run starts on floor 1", G.floor === 1 && G.p.coins === 100);
    ok("casino: floor plan is GRID x GRID",
      G.plan.length === C.GRID && G.plan.every(row => row.length === C.GRID));
    ok("casino: entry room is the lobby",
      C.roomKind(0, 0) === "entry" && dbg.room(0, 0).kind === "entry");
    ok("casino: elevator room is the far corner",
      C.roomKind(C.GRID - 1, C.GRID - 1) === "exit");
    ok("casino: a vault exists on the board",
      G.plan.some(row => row.includes("vault")));
    ok("casino: room kinds generate their line-ups",
      dbg.room(0, 0).machines.length === 6 && dbg.room(0, 0).guards.length === 0,
      dbg.room(0, 0).machines.length + " machines");

    // ---- sealed board edges keep you inside --------------------------------
    let p = G.p;
    p.x = C.W / 2; p.y = C.WALL + 2;
    dbg.update(1 / 60);
    ok("casino: sealed door bounces you back",
      G.roomX === 0 && G.roomY === 0 && p.y > C.WALL + 4,
      `room ${G.roomX},${G.roomY} y=${p.y.toFixed(1)}`);

    // ---- open doors move rooms ---------------------------------------------
    p.x = C.W - C.WALL - 2; p.y = C.H / 2;
    dbg.update(1 / 60);
    ok("casino: walking into an open door enters the next room",
      G.roomX === 1 && G.roomY === 0,
      `room ${G.roomX},${G.roomY}`);

    // ---- depth scales with the floor ---------------------------------------
    const depthF1 = C.roomDepth(0, 0);
    G.floor = 2;
    const depthF2 = C.roomDepth(0, 0);
    G.floor = 1;
    ok("casino: depth climbs across floors",
      depthF1 === 0 && depthF2 === 3, `${depthF1} -> ${depthF2}`);

    // ---- elevator: warded by the floor boss, then climbs -------------------
    G.floor = 2; C.newFloor();
    G.roomX = C.GRID - 1; G.roomY = C.GRID - 1;
    p.x = C.W / 2; p.y = C.H / 2 + 60; // walk up onto the pad
    C.onEnterRoom();
    const exit = C.curRoom();
    ok("casino: the exit room spawns a floor boss on F2+",
      exit.guards.some(g => g.type === "collector" || g.type === "roller"),
      exit.guards.map(g => g.type).join(","));
    p.x = C.W / 2; p.y = C.H / 2;
    dbg.tap("e");
    ok("casino: the boss wards the elevator", G.floor === 2,
      "floor " + G.floor);

    exit.guards = exit.guards.filter(g => !C.BOSS_TYPES.includes(g.type));
    dbg.tap("e");
    ok("casino: clearing the boss lets the elevator climb", G.floor === 3,
      "floor " + G.floor);
    ok("casino: arriving on a new floor lands you in the lobby",
      G.roomX === 0 && G.roomY === 0 && C.curRoom().kind === "entry");

    // ---- victory on the top floor -----------------------------------------
    G.floor = C.FLOORS; C.newFloor();
    G.roomX = C.GRID - 1; G.roomY = C.GRID - 1;
    p.x = C.W / 2; p.y = C.H / 2 + 60;
    C.onEnterRoom();
    C.curRoom().guards = C.curRoom().guards.filter(g =>
      !C.BOSS_TYPES.includes(g.type));
    p.x = C.W / 2; p.y = C.H / 2;
    dbg.tap("e");
    ok("casino: the final elevator wins the run", G.won === true);
    ok("casino: victory shows the ending overlay",
      !d.getElementById("victory").classList.contains("hide"));

    // Continue into endless mode.
    d.getElementById("victoryContinue").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    ok("casino: endless continues past the ending",
      G.floor === C.FLOORS + 1 && G.victory === false && C.curRoom().kind === "entry");

    // ---- a pull still runs end-to-end -------------------------------------
    dbg.newRun(false);
    G = dbg.G();
    const room = C.curRoom();
    const m = room.machines.find(mm => mm.kind === "slot");
    G.p.x = m.x; G.p.y = m.y + 60;
    // Fix the payout roll at a coin win so the drop is deterministic.
    const realRandom = w.Math.random;
    w.Math.random = () => 0.5;
    dbg.tap("e");
    ok("casino: E starts a machine pull", !!m.pull);
    // Step away so the loot magnet doesn't scoop the drop mid-test.
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    for (let i = 0; i < 300 && m.pull; i++) dbg.update(1 / 60);
    w.Math.random = realRandom;
    ok("casino: a pull finishes and drops loot",
      !m.pull && room.pickups.length > 0,
      room.pickups.map(k => k.kind).join(","));

    // ---- lounge comps one rest --------------------------------------------
    // Each plan is unique per floor number, and rooms cache per floor: walk
    // fresh floor numbers until a lounge shows up.
    let lounge = null;
    for (let t = 0; t < 60 && !lounge; t++) {
      G.floor = 20 + t;
      C.newFloor();
      for (let y = 0; y < C.GRID && !lounge; y++) {
        for (let x = 0; x < C.GRID && !lounge; x++) {
          if (C.roomKind(x, y) === "lounge") lounge = { x, y };
        }
      }
    }
    ok("casino: a lounge exists on a board", !!lounge);
    if (lounge) {
      G.p.hp = Math.max(1, G.p.maxHp - 1);
      const before = G.p.hp;
      G.roomX = lounge.x; G.roomY = lounge.y;
      C.onEnterRoom();
      ok("casino: lounge comps a heal once",
        G.p.hp === Math.min(G.p.maxHp, before + 1), `${before} -> ${G.p.hp}`);
      C.onEnterRoom();
      ok("casino: a lounge only comps one rest",
        G.p.hp === Math.min(G.p.maxHp, before + 1), `hp ${G.p.hp}`);
    }

    // ---- floor mutators ---------------------------------------------------
    dbg.newRun(false);
    G = dbg.G();
    ok("casino: every floor has a mutator",
      !!G.mutator && C.MUTATORS.some(m => m.id === G.mutator.id),
      G.mutator && G.mutator.label);
    const bronze = C.TIERS[0];
    const avgCoins = (mut, n) => {
      G.mutator = mut;
      let tot = 0;
      for (let i = 0; i < n; i++) {
        const pay = C.rollSlotPayout(bronze);
        tot += pay.coins || 0;
      }
      return tot / n;
    };
    const base = avgCoins({}, 4000), boosted = avgCoins({ coinMult: 2 }, 4000);
    ok("casino: mutators can multiply slot coin payouts",
      boosted > base * 1.7 && boosted < base * 2.3,
      `${base.toFixed(1)} -> ${boosted.toFixed(1)}`);

    // ---- shop + security rooms --------------------------------------------
    // One board carrying both keeps the current plan valid for both rooms.
    let pair2 = null;
    for (let t = 0; t < 300 && !pair2; t++) {
      G.floor = 40 + t; C.newFloor();
      let sh = null, se = null;
      for (let y = 0; y < C.GRID; y++) for (let x = 0; x < C.GRID; x++) {
        const k = C.roomKind(x, y);
        if (k === "shop") sh = { x, y };
        if (k === "security") se = { x, y };
      }
      if (sh && se) pair2 = { shop: sh, sec: se };
    }
    const shopAt = pair2 && pair2.shop, secAt = pair2 && pair2.sec;
    ok("casino: boards stock a shop and a security office", !!shopAt && !!secAt);

    G.p.coins = 1000;
    G.roomX = shopAt.x; G.roomY = shopAt.y;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 40;
    C.onEnterRoom();
    const shopRoom = C.curRoom();
    ok("casino: a shop stocks four offers", shopRoom.shop.length === 4);
    dbg.tap("e");
    ok("casino: E at the counter opens the chip cage",
      !!G.draft && G.draft.kind === "shop", G.draft && G.draft.kind);
    const buyBtn = [...d.querySelectorAll("#draftList button")]
      .find(b => /^Buy /.test(b.textContent));
    const coinsBefore = G.p.coins;
    if (buyBtn) buyBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    ok("casino: buying an offer spends coins and marks it sold",
      shopRoom.shop.some(o => o.bought) && G.p.coins < coinsBefore,
      `coins ${coinsBefore} -> ${G.p.coins}`);
    C.closeDraft();

    G.threat = 2;
    G.p.surveyT = 0;
    const silverBefore = G.p.tickets.silver;
    G.roomX = secAt.x; G.roomY = secAt.y;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 40;
    C.onEnterRoom();
    dbg.tap("e");
    ok("casino: the security console scores intel, threat and a ticket",
      G.threat === 1 && G.p.surveyT > 50 && G.p.tickets.silver === silverBefore + 1,
      `threat ${G.threat} survey ${G.p.surveyT} silver ${G.p.tickets.silver}`);
    const silverAfter = G.p.tickets.silver;
    dbg.tap("e");
    ok("casino: the console only pays once", G.p.tickets.silver === silverAfter);

    // ---- stake, timing bonus, jackpot pot ---------------------------------
    dbg.newRun(false);
    G = dbg.G();
    const sroom = C.curRoom();
    const sm = sroom.machines.find(x => x.kind === "slot");
    G.p.x = sm.x; G.p.y = sm.y + 60;
    const baseCost = C.slotCost(C.tierById(sm.tier));
    dbg.tap("z");
    ok("casino: Z cycles the stake",
      G.p.betIdx === 1 && C.slotCost(C.tierById(sm.tier)) === baseCost * 3,
      `bet ${G.p.betIdx}, cost ${C.slotCost(C.tierById(sm.tier))}`);
    const coins0 = G.p.coins;
    const realRandom3 = w.Math.random;
    w.Math.random = () => 0.5;
    dbg.tap("e");
    ok("casino: a bigger stake costs more",
      G.p.coins === coins0 - baseCost * 3, `${coins0} -> ${G.p.coins}`);
    ok("casino: stakes feed the room jackpot", (sroom.jackpot || 0) > 0,
      String(sroom.jackpot));
    sm.pull.timing.pos = 0.5;
    dbg.tap("e");
    ok("casino: a mid-spin E lands the timing bonus",
      !!sm.pull && sm.pull.timing.used && sm.pull.timing.hit);
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    for (let i = 0; i < 300 && sm.pull; i++) dbg.update(1 / 60);
    w.Math.random = realRandom3;
    ok("casino: a timing hit upgrades the payout to a ticket",
      sroom.pickups.some(k => k.kind === "ticket"),
      sroom.pickups.map(k => k.kind).join(","));

    sroom.jackpot = 500;
    w.Math.random = () => 0.005; // force 7-7-7
    G.p.x = sm.x; G.p.y = sm.y + 60;
    dbg.tap("e");
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    for (let i = 0; i < 300 && sm.pull; i++) dbg.update(1 / 60);
    w.Math.random = realRandom3;
    const potPick = sroom.pickups.filter(k => k.kind === "coins").pop();
    ok("casino: a jackpot pays the room pot and resets it",
      sroom.jackpot === 0 && !!potPick && potPick.amount >= 500,
      `pot ${sroom.jackpot}, paid ${potPick && potPick.amount}`);

    // ---- prize families ---------------------------------------------------
    dbg.newRun(false);
    G = dbg.G();
    const thornsRes = { category: "trait", name: "Thorns", description: "", rarity: 3, tags: [] };
    C.applyPrize(thornsRes);
    C.applyPrize(thornsRes);
    ok("casino: duplicate prizes upgrade a family",
      G.p.families.thorns === 2 && G.p.thorns === 2,
      `lv ${G.p.families.thorns}, thorns ${G.p.thorns}`);
    C.applyPrize({ category: "trait", name: "Thorns", description: "", rarity: 7, tags: [] });
    ok("casino: high rarity grants an extra family level",
      G.p.families.thorns === 3, String(G.p.families.thorns));
    for (const k of Object.keys(C.FAMILIES)) G.p.families[k] = 3;
    const coinsBeforeFam = G.p.coins;
    const maxNote = C.applyPrize({ category: "trait", name: "Plain", description: "", rarity: 4, tags: [] });
    ok("casino: a maxed collection pays coins",
      G.p.coins > coinsBeforeFam && /collection complete/.test(maxNote), maxNote);

    G.p.thorns = 3; G.p.armorPct = 0; G.p.mount = null; G.p.inv = 0;
    G.p.hp = G.p.maxHp;
    const gg = C.makeGuard(C.curRoom(), 1);
    gg.x = G.p.x + 6; gg.y = G.p.y; gg.hp = 9; gg.maxHp = 9; gg.shield = 0;
    C.curRoom().guards.push(gg);
    const gh0 = gg.hp;
    C.hurtPlayer(1, null);
    ok("casino: thorns damages the nearest guard", gg.hp < gh0, `${gh0} -> ${gg.hp}`);

    // Every fallback prize still does something: no bare stat essence.
    dbg.newRun(false);
    G = dbg.G();
    const pool = w.CHAOS_DATA.entries.filter(e => e.t !== "tree");
    let essence = 0;
    for (let i = 0; i < 300; i++) {
      const e = pool[Math.floor(Math.random() * pool.length)];
      const note = C.applyPrize({ category: e.f, name: e.name, description: e.d,
        rarity: e.r, tags: e.tags || [], meta: e.m || [], source: e.s }) || "";
      if (/^Prize essence/.test(note)) essence++;
    }
    ok("casino: no prize falls back to bare stat essence", essence === 0, String(essence));
    ok("casino: a run accumulates families",
      Object.keys(G.p.families || {}).length >= 8,
      Object.keys(G.p.families || {}).length + " families");
    C.closeDraft();

    // ---- gacha depth: modes, ten-pull, advantage, exchange ----------------
    dbg.newRun(false);
    G = dbg.G();
    const gRoom = C.curRoom();
    const gm = gRoom.machines.find(mm => mm.kind === "gacha");
    ok("casino: gacha modes cycle with X",
      (dbg.tap("x"), G.p.gachaMode === 1) && (dbg.tap("x"), G.p.gachaMode === 2) &&
      (dbg.tap("x"), G.p.gachaMode === 0));
    G.p.tickets[gm.tier] = 10;
    G.p.gachaMode = 2;
    G.p.x = gm.x; G.p.y = gm.y + 60;
    dbg.tap("e");
    ok("casino: a ten-pull spends ten tickets", (G.p.tickets[gm.tier] || 0) === 0,
      String(G.p.tickets[gm.tier]));
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    for (let i = 0; i < 400 && gm.pull; i++) dbg.update(1 / 60);
    const prizeDrops = gRoom.pickups.filter(k => k.kind === "prize").length;
    ok("casino: a ten-pull drops ten prizes", prizeDrops === 10, String(prizeDrops));

    G.p.tickets[gm.tier] = 3;
    G.p.gachaMode = 1;
    G.p.x = gm.x; G.p.y = gm.y + 60;
    dbg.tap("e");
    ok("casino: advantage opens a pick of three",
      !!G.draft && G.draft.kind === "gachapick" && G.draft.options.length === 3);
    ok("casino: advantage does not spend before the pick",
      G.p.tickets[gm.tier] === 3, String(G.p.tickets[gm.tier]));
    const pickBtn = [...d.querySelectorAll("#draftList button")]
      .find(b => !/Cancel/.test(b.textContent));
    if (pickBtn) pickBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    ok("casino: picking spends the tickets and drops the prize",
      G.p.tickets[gm.tier] === 0 &&
      gRoom.pickups.filter(k => k.kind === "prize").length === prizeDrops + 1);

    G.p.tickets.gold = 3;
    dbg.tap("v");
    ok("casino: V opens the ticket exchange",
      !!G.draft && G.draft.kind === "exchange", G.draft && G.draft.kind);
    C.exchangeTicket(2, 1);
    ok("casino: merging 3 tickets climbs a tier",
      G.p.tickets.gold === 0 && G.p.tickets.platinum === 1,
      `gold ${G.p.tickets.gold}, platinum ${G.p.tickets.platinum}`);
    C.exchangeTicket(3, -1);
    ok("casino: splitting 1 ticket drops a tier x3",
      G.p.tickets.platinum === 0 && G.p.tickets.gold === 3,
      `gold ${G.p.tickets.gold}, platinum ${G.p.tickets.platinum}`);
    C.closeDraft();

    // ---- new mechanics: shield, revive, chain, orbit, shatter, ops -------
    dbg.newRun(false);
    G = dbg.G();
    G.p.armorPct = 0; G.p.mount = null; G.p.inv = 0; G.p.hp = G.p.maxHp;
    G.p.shieldMax = 4; G.p.shield = 4;
    C.hurtPlayer(2, null);
    ok("casino: aegis shield absorbs before HP",
      G.p.hp === G.p.maxHp && G.p.shield === 2 && G.p.shieldT > 0,
      `hp ${G.p.hp}, shield ${G.p.shield}`);
    G.p.revive = 1; G.p.hp = 1; G.p.inv = 0; G.p.shield = 0;
    C.hurtPlayer(5, null);
    ok("casino: second wind revives instead of dying",
      G.G === undefined && G.p.revive === 0 && G.p.hp > 0 && G.over === false,
      `hp ${G.p.hp}, over ${G.over}`);

    G = dbg.G();
    const roomA = C.curRoom();
    roomA.guards = [];
    const ga = C.makeGuard(roomA, 1), gb = C.makeGuard(roomA, 1);
    ga.x = 300; ga.y = 270; ga.hp = 9; ga.maxHp = 9; ga.shield = 0;
    gb.x = 360; gb.y = 270; gb.hp = 9; gb.maxHp = 9; gb.shield = 0;
    roomA.guards.push(ga, gb);
    G.p.chain = 1;
    C.projs.push({ x: 299, y: 270, vx: 0, vy: 0, dmg: 2, foe: false, life: 1, element: null });
    C.updateProjectiles(1 / 60);
    ok("casino: chain arcs a hit to another guard", gb.hp < 9, `gb ${gb.hp}`);

    const gOrb = C.makeGuard(roomA, 1);
    gOrb.x = G.p.x + 30; gOrb.y = G.p.y; gOrb.hp = 9; gOrb.maxHp = 9; gOrb.shield = 0;
    roomA.guards.push(gOrb);
    G.p.orbits = 1;
    C.updateOrbits(1 / 60);
    ok("casino: orbiting blades cut nearby guards", gOrb.hp < 9, `hp ${gOrb.hp}`);

    const gSh = C.makeGuard(roomA, 1);
    gSh.x = 300; gSh.y = 300; gSh.hp = 20; gSh.maxHp = 20; gSh.shield = 0;
    G.p.shatter = 0.5;
    C.damageGuard(gSh, 4, null);
    const plainHit = 20 - gSh.hp;
    gSh.hp = 20; C.applyStatus(gSh, "slow", 3, 0.5);
    C.damageGuard(gSh, 4, null);
    ok("casino: shatter rewards debuffed targets", 20 - gSh.hp > plainHit,
      `${plainHit} vs ${20 - gSh.hp}`);

    ok("casino: new ops compile from their keywords",
      C.compileAbility({ name: "Chain Lightning", description: "", rarity: 5, tags: [] }).op === "chain" &&
      C.compileAbility({ name: "Orbital Swords", description: "", rarity: 5, tags: [] }).op === "orbit" &&
      C.compileAbility({ name: "Aegis Ward", description: "", rarity: 5, tags: [] }).op === "shield" &&
      C.compileAbility({ name: "Black Hole", description: "", rarity: 6, tags: [] }).op === "pull" &&
      C.compileAbility({ name: "Orbital Strike", description: "", rarity: 6, tags: [] }).op === "lobbed");
    // Bolt variants: the same op, different projectiles.
    const boltOf = n => C.compileAbility({ name: n, description: "", rarity: 6, tags: [] });
    ok("casino: bolts vary by keywords",
      boltOf("Fireball Volley").shots > 1 &&
      boltOf("Homing Missile").homing === 1 &&
      boltOf("Piercing Lance").pierce === 1 &&
      boltOf("Ricochet Bolt").bounces === 2 &&
      boltOf("Cannon Blast").explode > 0 &&
      boltOf("Rapid Fire Bolt").size < boltOf("Heavy Cannon").size,
      JSON.stringify([boltOf("Fireball Volley").shots, boltOf("Homing Missile").homing,
        boltOf("Piercing Lance").pierce, boltOf("Ricochet Bolt").bounces]));

    // A piercing bolt passes through two guards.
    dbg.newRun(false);
    G = dbg.G();
    const pRoom = C.curRoom();
    pRoom.guards = [];
    const p1 = C.makeGuard(pRoom, 1), p2 = C.makeGuard(pRoom, 1);
    p1.x = G.p.x + 40; p1.y = G.p.y; p1.hp = 9; p1.maxHp = 9; p1.shield = 0;
    p2.x = G.p.x + 80; p2.y = G.p.y; p2.hp = 9; p2.maxHp = 9; p2.shield = 0;
    pRoom.guards.push(p1, p2);
    C.projs.push({ x: G.p.x, y: G.p.y, vx: 400, vy: 0, dmg: 2, foe: false,
      life: 1, element: null, pierce: 1, hits: [] });
    for (let i = 0; i < 20; i++) C.updateProjectiles(1 / 60);
    ok("casino: a piercing bolt passes through a guard",
      p1.hp < 9 && p2.hp < 9, `${p1.hp}/${p2.hp}`);

    // A ricochet survives a wall by flipping direction.
    const bRoom = C.curRoom();
    bRoom.walls = [{ x: 300, y: 0, w: 40, h: C.H }];
    const bolt = { x: 280, y: 270, vx: 400, vy: 0, dmg: 1, foe: false,
      life: 1, element: null, bounces: 2 };
    C.projs.push(bolt);
    for (let i = 0; i < 5; i++) C.updateProjectiles(1 / 60);
    ok("casino: a ricochet bounces off a wall",
      C.projs.includes(bolt) && bolt.vx < 0, `vx ${bolt.vx}`);

    // Homing turns toward a guard.
    const hRoom = C.curRoom();
    hRoom.walls = [];
    hRoom.guards = [];
    const hg = C.makeGuard(hRoom, 1);
    hg.x = 300; hg.y = 100; hg.hp = 9; hg.shield = 0;
    hRoom.guards.push(hg);
    const seek = { x: 200, y: 400, vx: 0, vy: -300, dmg: 1, foe: false,
      life: 2, element: null, homing: 1 };
    C.projs.push(seek);
    for (let i = 0; i < 30; i++) C.updateProjectiles(1 / 60);
    ok("casino: a homing bolt steers toward a guard",
      C.projs.includes(seek) ? seek.vx > 5 : true,
      `vx ${seek.vx && seek.vx.toFixed(1)}`);

    ok("casino: new familiar roles",
      C.petRole("Bombardier Beetle", [], "") === "bomber" &&
      C.petRole("Pickpocket Imp", [], "") === "thief",
      C.petRole("Bombardier Beetle", [], "") + "/" + C.petRole("Pickpocket Imp", [], ""));

    ok("casino: speed/social/magic traits grant mechanics",
      (() => {
        const before = JSON.parse(JSON.stringify(G.p));
        C.applyPrize({ category: "trait", name: "Swift", description: "", rarity: 3, tags: [] });
        C.applyPrize({ category: "trait", name: "Charismatic Leader", description: "", rarity: 3, tags: [] });
        const fam = G.p.families || {};
        return fam.dodge >= 1 && fam.pack >= 1 &&
          G.p.stats.SPD === before.stats.SPD && G.p.stats.CHA === before.stats.CHA;
      })(), JSON.stringify(G.p.families));

    // ---- juice: rare prize reveal + floor transition flash ----------------
    dbg.newRun(false);
    G = dbg.G();
    const revBox = d.getElementById("reveal");
    revBox.classList.add("hide");
    const mkPrize = e => ({ kind: "prize", tier: "gold", bob: 0, age: 0,
      x: G.p.x, y: G.p.y, res: { name: e.name, rarity: e.r, category: e.f,
        source: e.s, description: e.d, tags: e.tags || [], meta: e.m || [], odds: 1 } });
    const rareItem = w.CHAOS_DATA.entries.find(e =>
      e.f === "item" && e.r >= 8 && !e.nsfw && !e.noncon);
    C.curRoom().pickups.push(mkPrize(rareItem));
    dbg.update(1 / 60);
    ok("casino: a rare prize pops a reveal",
      !revBox.classList.contains("hide") &&
      d.getElementById("revName").textContent === rareItem.name,
      rareItem.name);
    revBox.classList.add("hide");
    const junkItem = w.CHAOS_DATA.entries.find(e =>
      e.f === "item" && e.r < 2 && !e.nsfw && !e.noncon);
    C.curRoom().pickups.push(mkPrize(junkItem));
    dbg.update(1 / 60);
    ok("casino: a common prize stays quiet", revBox.classList.contains("hide"),
      junkItem.name);
    C.takeElevator();
    ok("casino: changing floors flashes the screen", G.flash > 0, String(G.flash));

    // ---- pause menu, settings, touch controls -----------------------------
    dbg.newRun(false);
    G = dbg.G();
    w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok("casino: Esc pauses",
      G.paused === true && !d.getElementById("pause").classList.contains("hide"));
    const tPaused = G.t;
    dbg.update(1 / 60);
    ok("casino: a paused sim does not advance", G.t === tPaused);
    w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok("casino: Esc resumes", G.paused === false);

    C.setSetting("touch", "on");
    ok("casino: settings persist",
      JSON.parse(w.localStorage.getItem("chaosCasinoSettings.v1")).touch === "on");
    ok("casino: the touch layer shows when enabled",
      !d.getElementById("touch").classList.contains("hide"));
    const eBtn = d.querySelector('#tbuttons button[data-key="e"]');
    eBtn.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
    ok("casino: touch buttons hold a key", C.keys.e === true);
    eBtn.dispatchEvent(new w.Event("pointerup", { bubbles: true }));
    ok("casino: touch buttons release a key", C.keys.e === false);

    const stick = d.getElementById("stick");
    stick.dispatchEvent(new w.MouseEvent("pointerdown",
      { clientX: 20, clientY: 0, bubbles: true }));
    ok("casino: the joystick sets a direction", !!C.touchDir && C.touchDir.x > 0,
      JSON.stringify(C.touchDir));
    const px0 = G.p.x;
    dbg.update(1 / 60);
    ok("casino: the joystick moves the player", G.p.x > px0,
      `${px0} -> ${G.p.x}`);
    stick.dispatchEvent(new w.MouseEvent("pointerup", { bubbles: true }));
    ok("casino: releasing the joystick stops", !C.touchDir);
    C.setSetting("touch", "auto");

    // ---- stealth: LOS, cones, chase/search, cameras -----------------------
    const fakeRoom = { walls: [{ x: 400, y: 0, w: 40, h: 540 }], tempWalls: [] };
    ok("casino: walls block line of sight",
      C.hasLos(fakeRoom, 100, 270, 700, 270) === false &&
      C.hasLos(fakeRoom, 100, 100, 300, 100) === true);
    const coneGd = { x: 0, y: 0, facing: 0 };
    ok("casino: guards only see inside their cone",
      C.inCone(coneGd, 100, 0) && !C.inCone(coneGd, -100, 0) &&
      C.inCone(coneGd, -20, 0), "close range is a blind-spot exception");

    dbg.newRun(false);
    G = dbg.G();
    const room2 = C.curRoom();
    room2.guards = [];
    const gd = C.makeGuard(room2, 1);
    gd.x = 200; gd.y = 270; gd.facing = 0; gd.speed = 0;
    gd.state = "patrol"; gd.chase = false; gd.sight = 215;
    room2.guards.push(gd);
    G.p.x = 300; G.p.y = 270; G.p.inv = 999;
    C.updateGuards(1 / 60);
    ok("casino: a guard that sees you gives chase", gd.state === "chase",
      String(gd.state));
    G.p.x = 850; G.p.y = 500;
    for (let i = 0; i < 200; i++) C.updateGuards(1 / 60);
    ok("casino: losing sight starts a search", gd.state === "search",
      String(gd.state));
    for (let i = 0; i < 400; i++) C.updateGuards(1 / 60);
    ok("casino: a tired search returns to patrol", gd.state === "patrol",
      String(gd.state));
    C.alertGuard(gd, 111, 222);
    ok("casino: noise sends guards to investigate",
      gd.state === "search" && gd.target && gd.target.x === 111,
      JSON.stringify(gd.target));
    gd.state = "chase"; gd.chase = true;
    C.alertGuard(gd, 0, 0);
    ok("casino: noise never downgrades a chase", gd.state === "chase");

    // Cameras: expose yourself to one and the alarm goes up.
    let camAt = null;
    for (let t = 0; t < 80 && !camAt; t++) {
      G.floor = 60 + t; C.newFloor();
      for (let y = 0; y < C.GRID && !camAt; y++) for (let x = 0; x < C.GRID && !camAt; x++) {
        if (C.roomKind(x, y) === "security") camAt = { x, y };
      }
    }
    ok("casino: a security office exists for camera tests", !!camAt);
    G.roomX = camAt.x; G.roomY = camAt.y;
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    C.onEnterRoom();
    const secRoom = C.curRoom();
    secRoom.guards = [];
    const cam = secRoom.cameras[0];
    ok("casino: security rooms carry cameras", !!cam);
    for (let i = 0; i < 60; i++) {
      G.p.x = cam.x + Math.cos(cam.a) * 60;
      G.p.y = cam.y + Math.sin(cam.a) * 60;
      C.updateGuards(1 / 60);
    }
    ok("casino: a camera raises the alarm", secRoom.alert > 0, String(secRoom.alert));
    C.useConsole(secRoom);
    ok("casino: the console loops the cameras",
      secRoom.cameras.every(c => c.off === true));
    secRoom.alert = 0;
    for (let i = 0; i < 60; i++) C.updateGuards(1 / 60);
    ok("casino: looped cameras no longer spot you", secRoom.alert === 0);

    // ---- blackjack table, event altar, themed bosses ----------------------
    ok("casino: blackjack counts soft hands",
      C.bjTotal([{ rank: "A" }, { rank: "K" }]) === 21 &&
      C.bjTotal([{ rank: "A" }, { rank: "6" }, { rank: "10" }]) === 17);

    // Find one board that carries both, so the current plan stays valid.
    let pair = null;
    for (let t = 0; t < 300 && !pair; t++) {
      G.floor = 200 + t; C.newFloor();
      let tb = null, ev = null;
      for (let y = 0; y < C.GRID; y++) for (let x = 0; x < C.GRID; x++) {
        const k = C.roomKind(x, y);
        if (k === "table") tb = { x, y };
        if (k === "event") ev = { x, y };
      }
      if (tb && ev) pair = { table: tb, event: ev };
    }
    const tableAt = pair && pair.table, eventAt = pair && pair.event;
    ok("casino: boards can stock a table and an event altar", !!tableAt && !!eventAt);

    G.p.coins = 500;
    G.roomX = tableAt.x; G.roomY = tableAt.y;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 40;
    C.onEnterRoom();
    dbg.tap("e");
    ok("casino: E at the table opens blackjack",
      !!G.draft && G.draft.kind === "blackjack", G.draft && G.draft.kind);
    const bjCoins = G.p.coins;
    const dealBtn = [...d.querySelectorAll("#draftList button")]
      .find(b => /^Deal /.test(b.textContent));
    if (dealBtn) dealBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    const bj = G.draft.bj;
    // A natural settles on the deal itself, so the coin delta varies then.
    ok("casino: dealing takes the bet and deals two cards each",
      bj.player.length === 2 && bj.dealer.length === 2 &&
      (bj.phase === "done" ? G.p.coins >= bjCoins - 25 : G.p.coins === bjCoins - 25),
      `${bjCoins} -> ${G.p.coins}, ${bj.player.length}/${bj.dealer.length}`);
    if (bj.phase === "play") {
      const stand = [...d.querySelectorAll("#draftList button")]
        .find(b => /^Stand/.test(b.textContent));
      if (stand) stand.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    }
    ok("casino: a hand resolves with a message",
      bj.phase === "done" && !!bj.result, bj.result);
    C.closeDraft();

    G.p.coins = 500;
    G.roomX = eventAt.x; G.roomY = eventAt.y;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 40;
    C.onEnterRoom();
    dbg.tap("e");
    ok("casino: E at the altar opens an event",
      !!G.draft && G.draft.kind === "event", G.draft && G.draft.kind);
    const choice = [...d.querySelectorAll("#draftList button")]
      .find(b => !/ dim/.test(b.className));
    if (choice) choice.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    ok("casino: an event choice resolves and spends the altar",
      C.curRoom().event.used === true &&
      /Leave/.test(d.getElementById("draftList").textContent));
    C.closeDraft();
    dbg.tap("e");
    ok("casino: a spent altar says so",
      /Spent altar/.test(d.getElementById("cardTitle").textContent),
      d.getElementById("cardTitle").textContent);

    ok("casino: floor bosses are themed",
      C.floorBossKind(2) === "roller" && C.floorBossKind(3) === "collector" &&
      C.floorBossKind(C.FLOORS) === "house");
    G.floor = C.FLOORS; C.newFloor();
    G.roomX = C.GRID - 1; G.roomY = C.GRID - 1;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 60;
    C.onEnterRoom();
    ok("casino: the penthouse elevator is held by the House",
      C.curRoom().guards.some(g => g.type === "house"),
      C.curRoom().guards.map(g => g.type).join(","));

    // ---- save / resume ----------------------------------------------------
    dbg.newRun(false);
    G = dbg.G();
    G.p.coins = 4242;
    G.roomX = 1; G.roomY = 1;
    C.onEnterRoom();
    const floorBefore = G.floor, depthBefore = C.curRoom().depth;
    ok("casino: an active run saves", C.saveRun() === true && C.hasSavedRun());
    dbg.newRun(false); // wipe the in-memory run, keep the save
    ok("casino: the save is independent of the live run",
      C.G.p.coins === 100 && C.G.roomX === 0);
    ok("casino: a saved run resumes", C.loadRun() === true);
    G = dbg.G();
    ok("casino: resume restores the run",
      G.p.coins === 4242 && G.roomX === 1 && G.roomY === 1 &&
      G.floor === floorBefore && C.curRoom().depth === depthBefore &&
      C.G.title === false,
      `${G.p.coins} coins, room ${G.roomX},${G.roomY}, floor ${G.floor}`);

    const savedRun = w.localStorage.getItem("chaosCasinoRun.v1");

    C.openDraft({ kind: "manage" });
    ok("casino: a draft state is never saved", C.saveRun() === false);
    C.closeDraft();

    C.die();
    ok("casino: death clears the saved run", C.hasSavedRun() === false);
    C.newRun(false);

    // Cross-refresh: a second page boots with the stored run and continues.
    const { dom: dom2 } = await boot({ "chaosCasinoRun.v1": savedRun });
    const w2 = dom2.window, d2 = w2.document;
    const contBtn = d2.getElementById("continueBtn");
    ok("casino: a saved run surfaces the continue button",
      !!contBtn && contBtn.style.display !== "none");
    contBtn.dispatchEvent(new w2.MouseEvent("click", { bubbles: true }));
    const G2 = w2.__casinoDebug.G();
    ok("casino: continue restores the run after a reload",
      G2.p.coins === 4242 && G2.roomX === 1 && G2.floor === floorBefore,
      `${G2.p.coins} coins, room ${G2.roomX},${G2.roomY}`);
    dom2.window.close();

    // ---- comp track -------------------------------------------------------
    w.localStorage.removeItem("chaosCasinoMeta.v1");
    const meta0 = C.getMeta();
    ok("casino: comp track starts empty", meta0.chips === 0 && !meta0.unlocked.ticket);
    C.saveMeta({ chips: 20, unlocked: {} });
    ok("casino: buying an unlock spends chips",
      C.buyMeta("ticket") === true && C.getMeta().chips === 17 &&
      C.getMeta().unlocked.ticket === true);
    ok("casino: an unlock cannot be bought twice", C.buyMeta("ticket") === false);
    C.saveMeta({ chips: 100, unlocked: {
      ticket: true, parts: true, coins: true, luck: true, insurance: true, hp: true, pet: true } });
    dbg.newRun(false);
    G = dbg.G();
    ok("casino: comp unlocks seed a fresh run",
      G.p.tickets.silver === 1 && G.p.parts === 4 && G.p.coins === 150 &&
      G.p.stats.LCK === 11 && G.p.maxHp === 4 && G.p.freePull === true &&
      G.p.pets.length === 1,
      `coins ${G.p.coins} hp ${G.p.maxHp} pets ${G.p.pets.length}`);
    const insuranceRoom = C.curRoom();
    const insMachine = insuranceRoom.machines.find(m => m.kind === "slot");
    G.p.x = insMachine.x; G.p.y = insMachine.y + 60;
    const insCoins = G.p.coins;
    dbg.tap("e");
    ok("casino: the insured pull is free",
      !!insMachine.pull && G.p.coins === insCoins && G.p.freePull === false,
      `${insCoins} -> ${G.p.coins}`);
    const banked = C.getMeta().chips;
    const earned = C.grantChips();
    ok("casino: ending a run banks comp chips",
      earned > 0 && C.getMeta().chips === banked + earned, String(earned));

    dom.window.close();
  } finally {
    server.kill();
  }
  console.log(failures ? `${failures} FAILURES` : "ALL PASS");
  process.exit(failures ? 1 : 0);
})();

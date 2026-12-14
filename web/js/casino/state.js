"use strict";
/* Run state: rooms (+maze walls, pickups), player, input, collision.
 * Depends on: config, dom, legacy, hud/pulls (runtime calls). */
(function (C) {
  C.rooms = new Map();
  C.projs = [];
  C.floaters = [];
  C.rings = [];
  C.beams = [];
  C.delayed = [];
  C.keys = {};
  C.G = null;
  let attackQueued = false;
  let weaponQueued = false;
  C.queueAttack = function () { attackQueued = true; };
  C.queueWeapon = function () { weaponQueued = true; };
  // Returns true once per queued click.
  C.takeAttack = function () {
    const a = attackQueued || !!C.keys["j"];
    attackQueued = false;
    return a;
  };
  C.takeWeapon = function () {
    const w = weaponQueued || !!C.keys["f"];
    weaponQueued = false;
    return w;
  };

  C.roomKey = (x, y) => (C.G ? C.G.floor : 1) + ":" + x + "," + y;
  C.inBounds = (x, y) => x >= 0 && y >= 0 && x < C.GRID && y < C.GRID;
  // Depth keeps climbing across floors: local rooms span 0..3 each floor,
  // so machine tiers and danger scale with the floor rather than the walk.
  C.roomDepth = function (x, y) {
    return ((C.G ? C.G.floor : 1) - 1) * 3 + Math.floor((x + y) / 2);
  };

  // Persistent one-liners describing what each prize does (see the build bar).
  C.noteBuild = function (txt, cls) {
    C.G.p.buildLog.push({ txt, cls: cls || "" });
    if (C.G.p.buildLog.length > 10) C.G.p.buildLog.shift();
  };

  function blankTickets() {
    const t = {};
    for (const tier of C.TIERS) t[tier.id] = 0;
    return t;
  }

  C.newRun = function (showTitle, useBanked) {
    C.G = {
      over: false, title: showTitle !== false, t: 0, kills: 0, pulls: 0, threat: 0,
      floor: 1, plan: null, won: false, victory: false, retired: false,
      roomX: 0, roomY: 0, waveT: 50, maxDepth: 0,
      feats: {}, curses: [], costMult: 1, guardBonus: 0, alertMult: 1, prizeLog: [],
      machine: null,
      p: {
        x: C.W / 2, y: C.H / 2 + 60, r: 10, hp: 3, maxHp: 3,
        stats: Object.assign({}, C.BASE_STATS),
        curseHp: 0, moveMult: 1,
        coins: 100, tickets: blankTickets(), betIdx: 0, gachaMode: 0,
        weapon: null, dmg: 1, range: 74, atkCd: 0, rollCd: 0, rollT: 0, inv: 0, flashT: 0, moving: false,
        pullMul: 1, discount: 0, coinBonus: 0, pickupBonus: 0, timeBonus: 0, pets: [],
        slots: [], stash: [], abilitiesOwned: 0, facing: 0,
        dashDx: null, dashDy: null, dashSpd: 0, statuses: {},
        buildLog: [], stable: [], cloakT: 0, armorPct: 0, surge: null, stance: null, mount: null,
        elemBonus: {}, resist: {}, regen: 0, regenT: 0, tagSetsGranted: {},
        healBonus: 0, rollCdMax: 5, threatDecayT: 0, rangedBonus: 0, draft: null,
        meleeBonus: 0, wrecker: 0,
        parts: 0, survey: false, surveyT: 0,
        sightMult: 1, cdrMult: 1, healMult: 1, dmgTakenMult: 1, dmgDealtMult: 1, ghost: 0,
        regenOff: false, armorLock: false, pacifist: false,
        dmgTakenElementalOnly: false,
        ammo: 12, mana: 60,
        satchel: { bomb: null, potion: null, decoy: null }, satSel: "bomb", restockT: 0,
      },
      cardT: 0, shake: 0,
    };
    C.rooms.clear();
    C.projs.length = 0;
    C.floaters.length = 0;
    C.rings.length = 0;
    C.beams.length = 0;
    C.delayed.length = 0;
    C.particles.length = 0;
    // Queued death-screen curses land on the fresh run.
    for (const pick of C.pendingCurses.splice(0, C.pendingCurses.length)) {
      C.applyPick(C.G, pick);
    }
    // Last run's slot-machine spoils (forfeited by fresh starts).
    let spoils = "";
    if (useBanked !== false && C.banked) spoils = C.applyBanked(C.G.p);
    C.newFloor();
    if (C.resetInputEdges) C.resetInputEdges();
    C.getRoom(0, 0);
    // Permanent comp unlocks apply once the room cache is primed (stat
    // helpers refresh the HUD, which reads the current room).
    if (C.applyMeta) C.applyMeta(C.G.p);
    C.hideDeath();
    C.updateHud();
    C.renderCurseList();
    C.renderBest();
    if (C.G.title) {
      C.showTitle();
    } else {
      C.hideTitle();
      C.showCard(spoils ? "Last run's spoils: " + spoils : "Soul traded: +100 coins",
        spoils ? "The dead man's machine provides. Spend it well."
          : "Slots give coins/tickets. Feed tickets to gacha. Security wants your soul. Run.",
        "Press E at a machine, then move, come back for the loot.", 5200);
    }
  };

  C.startGame = function () {
    if (!C.G || !C.G.title) return;
    C.G.title = false;
    // A fresh run replaces any saved one.
    if (C.clearSavedRun) C.clearSavedRun();
    C.hideTitle();
    C.showCard("Find a machine, press E, keep moving",
      "Pulls finish on their own and drop loot on the floor. Guards hear pulls, don't get cornered.",
      "Deeper doors, better machines. Good luck.", 5200);
  };

  // ---- maze walls (seeded by room coords: stable across revisits) ----
  function rectsOverlap(a, b, pad) {
    const p = pad || 0;
    return a.x < b.x + b.w + p && a.x + a.w + p > b.x &&
      a.y < b.y + b.h + p && a.y + a.h + p > b.y;
  }

  C.genWalls = function (rx, ry, depth) {
    const rnd = C.rng((rx * 73856093) ^ (ry * 19349663) ^ 0x9e37);
    const walls = [];
    // Middle band only: machine strips (top/bottom) and door cross stay clear.
    const x0 = 90, x1 = 870, y0 = 155, y1 = 385;
    const corridors = [
      { x: C.W / 2 - 60, y: 0, w: 120, h: C.H },
      { x: 0, y: C.H / 2 - 55, w: C.W, h: 110 },
    ];
    const target = depth === 0 ? 2 + Math.floor(rnd() * 2) : 4 + Math.floor(rnd() * 3);
    // Verticals stay short: only the strips above/below the E/W corridor
    // clear it, so tall bars could never land (and rooms looked all-flat).
    const tryBar = (horiz, pad) => {
      const w = horiz ? 110 + rnd() * 120 : 16;
      const h = horiz ? 16 : 36 + rnd() * 18;
      const r = { x: x0 + rnd() * (x1 - x0 - w), y: y0 + rnd() * (y1 - y0 - h), w, h, horiz };
      if (corridors.some(c => rectsOverlap(r, c, 4))) return false;
      if (walls.some(o => rectsOverlap(r, o, pad == null ? 30 : pad))) return false;
      walls.push(r);
      return true;
    };
    let tries = 0;
    while (walls.length < target && tries++ < 80) tryBar(rnd() < 0.5);
    // Guarantee maze feel: at least 2 verticals and 1 horizontal.
    // Top-ups nestle closer (pad 12) so corners form L/T shapes.
    tries = 0;
    while (walls.filter(w => !w.horiz).length < 2 && tries++ < 300) tryBar(false, 12);
    tries = 0;
    while (!walls.some(w => w.horiz) && tries++ < 300) tryBar(true, 12);
    return walls;
  };

  // Solid rects for collision: walls + conjured walls + machine bodies.
  C.solids = function (room) {
    const out = room.walls.slice();
    if (room.tempWalls) for (const w of room.tempWalls) out.push(w);
    for (const m of room.machines) {
      out.push({ x: m.x - C.MW / 2, y: m.y - C.MH / 2, w: C.MW, h: C.MH });
    }
    return out;
  };

  // Push a circle out of solid rects. Returns [x, y].
  C.collideCircle = function (x, y, r, rects) {
    for (const rc of rects) {
      const cx = Math.max(rc.x, Math.min(x, rc.x + rc.w));
      const cy = Math.max(rc.y, Math.min(y, rc.y + rc.h));
      const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      if (d2 === 0) {
        const l = x - rc.x, rr = rc.x + rc.w - x, tp = y - rc.y, bb = rc.y + rc.h - y;
        const m = Math.min(l, rr, tp, bb);
        if (m === l) x = rc.x - r;
        else if (m === rr) x = rc.x + rc.w + r;
        else if (m === tp) y = rc.y - r;
        else y = rc.y + rc.h + r;
      } else {
        const d = Math.sqrt(d2);
        x = cx + dx / d * r;
        y = cy + dy / d * r;
      }
    }
    return [x, y];
  };

  C.pointBlocked = function (room, x, y) {
    const solids = room.walls; // projectiles fly over machines, not walls
    for (const rc of solids) {
      if (x >= rc.x && x <= rc.x + rc.w && y >= rc.y && y <= rc.y + rc.h) return true;
    }
    return false;
  };

  // Conjured walls stop foe shots only (your magic, your rules).
  C.pointBlockedTemp = function (room, x, y) {
    for (const rc of (room.tempWalls || [])) {
      if (x >= rc.x && x <= rc.x + rc.w && y >= rc.y && y <= rc.y + rc.h) return true;
    }
    return false;
  };

  function clearOfSolids(room, x, y, r) {
    for (const s of C.solids(room)) {
      const cx = Math.max(s.x, Math.min(x, s.x + s.w));
      const cy = Math.max(s.y, Math.min(y, s.y + s.h));
      if (Math.hypot(x - cx, y - cy) < r + 8) return false;
    }
    return true;
  }

  // One board per floor. Entry and elevator corners are fixed; the middle
  // cells get a shuffled mix of room types so every floor reads differently.
  C.newFloorPlan = function () {
    const N = C.GRID;
    const plan = Array.from({ length: N }, () => Array(N).fill("hall"));
    plan[0][0] = "entry";
    plan[N - 1][N - 1] = "exit";
    const cells = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if ((x === 0 && y === 0) || (x === N - 1 && y === N - 1)) continue;
      cells.push([x, y]);
    }
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = cells[i]; cells[i] = cells[j]; cells[j] = t;
    }
    // Vault and chip cage every floor; three more rotate from the rest so
    // floors read differently (and not every floor has a table/office).
    const extras = ["gacha", "lounge", "security", "table", "event"];
    for (let i = extras.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = extras[i]; extras[i] = extras[j]; extras[j] = t;
    }
    ["vault", "shop"].concat(extras.slice(0, 3)).forEach((kind, i) => {
      const c = cells[i];
      if (c) plan[c[1]][c[0]] = kind;
    });
    return plan;
  };

  // Floor mutators: one per floor, always visible in the HUD. They are
  // hooks read by machine payouts, guard stats and wave pacing.
  C.MUTATORS = [
    { id: "audit", label: "Audit night", desc: "+1 guard per room", bad: true, guards: 1 },
    { id: "loose", label: "Loose slots", desc: "Slot coin payouts +20%", good: true, coinMult: 1.2 },
    { id: "rush", label: "Rush hour", desc: "Waves arrive 25% sooner", bad: true, waveMult: 0.75 },
    { id: "comp", label: "Comp night", desc: "Jackpots twice as likely", good: true, jackpot: 0.01 },
    { id: "lockdown", label: "Lockdown drill", desc: "Guards move 20% faster", bad: true, guardSpeed: 1.2 },
    { id: "quiet", label: "Quiet floor", desc: "Guards move 15% slower", good: true, guardSpeed: 0.85 },
    { id: "highlimit", label: "High-limit night", desc: "Slot tickets one tier richer", good: true, ticketPlus: 1 },
  ];
  C.newFloor = function () {
    C.G.plan = C.newFloorPlan();
    const prev = C.G.mutator && C.G.mutator.id;
    const opts = C.MUTATORS.filter(m => m.id !== prev);
    C.G.mutator = opts[Math.floor(Math.random() * opts.length)];
  };
  C.roomKind = function (x, y) {
    return (C.G.plan && C.G.plan[y] && C.G.plan[y][x]) || "hall";
  };
  C.elevatorPos = () => ({ x: C.W / 2, y: C.H / 2 });

  // The chip cage stocks four distinct offers per shop room. Prices scale
  // with the floor; stock is rolled once and stays fixed for the room.
  C.rollShop = function (room) {
    const depth = room.depth;
    const tiers = C.allowedTiers(depth);
    const pickTier = () => tiers[Math.floor(Math.random() * tiers.length)];
    const pool = [
      () => ({ kind: "heal", label: "Comped buffet", desc: "Heal 2 HP",
        price: 18 + depth * 3 }),
      () => { const t = pickTier(); return { kind: "ticket", arg: t.id,
        label: "Chip cage", desc: "1× " + t.label + " ticket",
        price: Math.round(20 + C.tierIdx(t.id) * 25) }; },
      () => ({ kind: "end", label: "House doctor", desc: "+2 END (max HP)",
        price: 45 + depth * 6 }),
      () => { const st = C.STAT_NAMES[Math.floor(Math.random() * C.STAT_NAMES.length)];
        return { kind: "stat", arg: st, label: "Table coach", desc: "+1 " + st,
          price: 35 + depth * 4 }; },
      () => ({ kind: "parts", label: "Maintenance bay", desc: "+6 🧩 parts",
        price: 24 }),
      () => ({ kind: "consumable", label: "Vending machine",
        desc: "a random satchel item", price: 20 }),
      () => ({ kind: "survey", label: "Pit boss tip sheet",
        desc: "60s of door intel", price: 22 }),
      () => ({ kind: "bribe", label: "Bribe the pit boss",
        desc: "Threat -1", price: 60 }),
      () => ({ kind: "pet", label: "Adoption corner", desc: "a familiar",
        price: 120 }),
    ];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, 4).map(make => Object.assign(make(), { bought: false }));
  };

  // Back-room events: one altar per event room, a short choice with a cost,
  // a boon, or both. The altar is spent after the choice.
  C.EVENTS = [
    { id: "loan", title: "🦈 The loan shark",
      text: "A shark in a cheap suit peels off a fat stack. \"Interest is... spiritual.\"",
      choices: [
        { label: "Take 120 coins (Threat +1)", apply(G) {
            G.p.coins += 120; G.threat += 1;
            return "You pocket 120 coins. Security marks you."; } },
        { label: "Walk away", apply() { return "You keep your soul. For now."; } },
      ] },
    { id: "wallet", title: "👛 Lost wallet",
      text: "A wallet on the carpet, still warm.",
      choices: [
        { label: "Keep the coins (+40🪙)", apply(G) {
            G.p.coins += 40; return "+40 coins."; } },
        { label: "Return it (+1 silver ticket)", apply(G) {
            G.p.tickets.silver++; return "The owner tips you: +1 silver ticket."; } },
      ] },
    { id: "idol", title: "🗿 Cursed idol",
      text: "It hums. It would look great in your inventory.",
      choices: [
        { label: "Take it (-1 max HP, +1 platinum ticket)", apply(G) {
            G.p.curseHp = (G.p.curseHp || 0) - 1;
            G.p.maxHp = C.maxHp();
            G.p.hp = Math.max(1, Math.min(G.p.hp, G.p.maxHp));
            G.p.tickets.platinum++;
            return "The idol drinks a little of you. +1 platinum ticket."; } },
        { label: "Leave it", apply() { return "The humming stops, disappointed."; } },
      ] },
    { id: "box", title: "📦 Mystery box",
      text: "Thirty coins, no questions, one box.",
      choices: [
        { label: "Pay 30🪙 and open it", cost: 30, apply(G) {
            G.p.coins -= 30;
            const tiers = C.allowedTiers(C.curRoom().depth);
            const t = tiers[Math.min(tiers.length - 1,
              Math.floor(Math.random() * tiers.length))];
            const g = C.gachaRoll(t.id, "random");
            const res = g.res;
            G.prizeLog.push({ name: res.name, rarity: res.rarity,
              category: res.category, source: res.source || "",
              description: res.description || "", odds: res.odds || 0,
              tags: res.tags || [] });
            return "[" + t.label + "] " + res.name + ": " + C.applyPrize(res); } },
        { label: "Leave it", apply() { return "The box waits."; } },
      ] },
    { id: "sweep", title: "🚨 Security sweep",
      text: "Boots, radios, and a clipboard with your face on it.",
      choices: [
        { label: "Bribe them (20🪙, Threat -1)", cost: 20, apply(G) {
            G.p.coins -= 20; G.threat = Math.max(0, G.threat - 1);
            return "The clipboard loses your page. Threat -1."; } },
        { label: "Slip away (+25 coins in the confusion)", apply(G) {
            G.p.coins += 25; return "You lift 25 coins on the way out."; } },
      ] },
    { id: "drinks", title: "🍸 Comped drinks",
      text: "The bartender slides something over.",
      choices: [
        { label: "Drink it (+1 HP)", apply(G) {
            G.p.hp = Math.min(G.p.maxHp, G.p.hp + 1); return "+1 HP."; } },
        { label: "Check the coaster (+10 coins)", apply(G) {
            G.p.coins += 10; return "A 10-coin chip hides under the glass."; } },
      ] },
    { id: "scrap", title: "🔧 Broken machine",
      text: "A dead cabinet, still warm, leaking parts.",
      choices: [
        { label: "Strip it (+5 🧩 parts)", apply(G) {
            G.p.parts += 5; return "+5 parts."; } },
        { label: "Kick it (random ticket)", apply(G) {
            const tk = ["bronze", "silver", "gold"][Math.floor(Math.random() * 3)];
            G.p.tickets[tk]++;
            return "It coughs up a " + tk + " ticket."; } },
      ] },
    { id: "donate", title: "🎩 The charity case",
      text: "A house suit asks for a donation to the \"Employee Relief Fund\".",
      choices: [
        { label: "Donate 50🪙 (+1 CHA)", cost: 50, apply(G) {
            G.p.coins -= 50; C.modStat("CHA", 1);
            return "+1 CHA. The suit is delighted."; } },
        { label: "Decline", apply() { return "The suit remembers your face."; } },
      ] },
  ];
  C.rollEvent = function () {
    return Object.assign({ used: false },
      C.EVENTS[Math.floor(Math.random() * C.EVENTS.length)]);
  };

  C.useConsole = function (room) {
    if (room.consoleUsed) {
      C.showCard("Console dark", "The security desk is already picked clean.", "", 1800);
      return;
    }
    room.consoleUsed = true;
    for (const cam of room.cameras || []) { cam.off = true; cam.spotT = 0; }
    C.G.threat = Math.max(0, C.G.threat - 1);
    C.G.p.surveyT = Math.max(C.G.p.surveyT || 0, 60);
    C.G.p.tickets.silver++;
    C.G.p.coins += 20;
    C.showCard("👁 Security files",
      "Cameras looped: 60s of door intel, Threat -1, +1 silver ticket, +20 coins.",
      "", 3200);
    C.updateHud();
  };

  // Center-stage props: shop counter, security console. Returns true when
  // the press was spent on a prop (so no machine pull starts).
  C.trySpecial = function () {
    const room = C.curRoom(), p = C.G.p;
    const near = (x, y, r) => Math.hypot(p.x - x, p.y - y) <= (r || 72);
    if (room.kind === "shop" && near(C.W / 2, C.H / 2)) {
      C.openDraft({ kind: "shop", room });
      return true;
    }
    if (room.kind === "security" && near(C.W / 2, C.H / 2)) {
      C.useConsole(room);
      return true;
    }
    if (room.kind === "table" && near(C.W / 2, C.H / 2)) {
      C.openDraft({ kind: "blackjack", room, bj: {
        stake: 0, player: [], dealer: [], phase: "bet", result: "" } });
      return true;
    }
    if (room.kind === "event" && near(C.W / 2, C.H / 2)) {
      if (room.event.used) {
        C.showCard("Spent altar", "The back room has nothing left to offer.", "", 1800);
        return true;
      }
      C.openDraft({ kind: "event", room, result: null });
      return true;
    }
    return false;
  };
  C.BOSS_TYPES = ["collector", "roller", "house"];
  C.exitBossAlive = function (room) {
    return (room.guards || []).some(g => C.BOSS_TYPES.includes(g.type));
  };
  // Each floor has its own gatekeeper; the penthouse is the House itself.
  C.floorBossKind = function (floor) {
    if (floor >= C.FLOORS) return "house";
    return floor % 2 === 0 ? "roller" : "collector";
  };

  C.getRoom = function (x, y) {
    x = Math.max(0, Math.min(C.GRID - 1, x));
    y = Math.max(0, Math.min(C.GRID - 1, y));
    const k = C.roomKey(x, y);
    if (C.rooms.has(k)) return C.rooms.get(k);
    const kind = C.roomKind(x, y);
    const depth = C.roomDepth(x, y);
    const danger = 1 + depth * 0.6 + Math.random() * 0.5;
    const room = {
      x, y, floor: C.G.floor, kind, depth, danger, machines: [], guards: [],
      vault: kind === "vault",
      walls: C.genWalls(x, y, depth), tempWalls: [], pickups: [], placed: [],
      scorch: [], alert: 0, _seen: false,
    };
    // Machine line-up by room type: 12 spots on the top/bottom strips.
    const MIX = {
      entry: { n: 6, gacha: 2 }, hall: { n: 12, gacha: 4 },
      gacha: { n: 12, gacha: 9 }, vault: { n: 12, gacha: 4 },
      exit: { n: 8, gacha: 3 }, lounge: { n: 2, gacha: 1 },
      shop: { n: 0, gacha: 0 }, security: { n: 0, gacha: 0 },
      table: { n: 0, gacha: 0 }, event: { n: 0, gacha: 0 },
    }[kind] || { n: 12, gacha: 4 };
    const pool = C.allowedTiers(depth);
    const tierPool = kind === "vault" && pool.length > 2 ? pool.slice(-2) : pool;
    const pickTier = () => {
      const P = tierPool;
      const ws = P.map((t, i) => (i + 1) * (depth >= t.minDepth + 2 ? 2 : 1));
      let tot = 0; for (const w of ws) tot += w;
      let r = Math.random() * tot;
      for (let i = 0; i < P.length; i++) { r -= ws[i]; if (r <= 0) return P[i]; }
      return P[P.length - 1];
    };
    const spots = [];
    for (let i = 0; i < 6; i++) spots.push({ x: 120 + i * 144, y: C.WALL + 46 });
    for (let i = 0; i < 6; i++) spots.push({ x: 120 + i * 144, y: C.H - C.WALL - 46 });
    // Shuffle kinds so gacha isn't always the bottom row.
    const kinds = [];
    for (let i = 0; i < MIX.n; i++) kinds.push(i < MIX.gacha ? "gacha" : "slot");
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = kinds[i]; kinds[i] = kinds[j]; kinds[j] = t;
    }
    kinds.forEach((mk, i) => {
      const t = pickTier();
      room.machines.push({
        id: i, kind: mk, tier: t.id, color: t.color, pull: null,
        hp: 3 + C.tierIdx(t.id), maxHp: 3 + C.tierIdx(t.id),
        idleSyms: ["◈", "◈", "◈"], lastPrize: null,
        cat: mk === "gacha"
          ? (Math.random() < 0.55 ? "random" : C.CATS[Math.floor(Math.random() * C.CATS.length)])
          : null,
        x: spots[i].x, y: spots[i].y,
      });
    });
    // Guards by room type: entry and lounges are calm, vaults run a skeleton
    // crew, exits hold a gatekeeper (the boss joins on first entry at F2+).
    const mutGuards = (C.G.mutator && C.G.mutator.guards) || 0;
    const nGuards = kind === "entry" || kind === "lounge" || kind === "shop" ||
        kind === "event" ? 0
      : kind === "security" ? 2
      : kind === "table" ? 1
      : kind === "vault" ? 1
      : kind === "exit" ? 1
      : Math.min(6, 1 + Math.floor(danger / 1.6) + (C.G.guardBonus || 0) + mutGuards);
    let placed = 0, guardTries = 0;
    while (placed < nGuards && guardTries++ < 40) {
      const gd = C.makeGuard(room, danger);
      if (!clearOfSolids(room, gd.x, gd.y, 10)) continue;
      room.guards.push(gd);
      placed++;
    }
    if (kind === "shop") room.shop = C.rollShop(room);
    if (kind === "event") room.event = C.rollEvent(room);
    if (kind === "security") {
      room.cameras = [
        { x: C.WALL + 40, y: C.WALL + 40, phase: 0 },
        { x: C.W - C.WALL - 40, y: C.WALL + 40, phase: 2.1 },
      ].map(c => Object.assign(c, {
        base: Math.atan2(C.H / 2 - c.y, C.W / 2 - c.x),
        a: 0, spotT: 0, off: false,
      }));
      for (const c of room.cameras) c.a = c.base;
    }
    C.rooms.set(k, room);
    return room;
  };

  C.curRoom = function () { return C.getRoom(C.G.roomX, C.G.roomY); };

  // Neighbor intel for surveyed doors (generates + caches the neighbor room).
  // Returns {depth, guards, best} where best is {label, color} of top machine.
  C.neighborInfo = function (dx, dy) {
    const nx = C.G.roomX + dx, ny = C.G.roomY + dy;
    if (!C.inBounds(nx, ny)) return null; // board edge: sealed
    const room = C.getRoom(nx, ny);
    let best = null;
    for (const m of room.machines) {
      if (!best || C.tierIdx(m.tier) > C.tierIdx(best.tier)) best = m;
    }
    const t = best ? C.tierById(best.tier) : null;
    return {
      depth: room.depth, guards: room.guards.length,
      best: t ? { label: t.label.slice(0, 4), color: t.color } : null,
    };
  };

  // Bosses: the Collector (slow tank, threat waves) and the High Roller
  // (fast skirmisher haunting deep vaults). Both pay out in loot showers.
  C.makeBoss = function (room, danger, depth, kind) {
    const b = C.makeGuard(room, danger, true);
    b.affix2 = null;
    b.element = null;
    b.sight = 999;
    b.ranged = true;
    b.chase = true;
    b.x = C.WALL + 80;
    b.y = C.WALL + 100 + Math.random() * 80;
    if (kind === "house") {
      b.hp = 34 + depth * 3;
      b.speed = 122;
      b.affix = "elemental";
      b.element = Math.random() < 0.5 ? "fire" : "frost";
      b.type = "house";
      b.touchDmg = 2;
      b.size = 1.9;
      b.ranged = true;
      b.sumCd = 5;
    } else if (kind === "roller") {
      b.hp = 14 + depth * 2;
      b.speed = 175;
      b.affix = "charger";
      b.dashCd = 1.5;
      b.type = "roller";
      b.touchDmg = 1;
      b.size = 1.4;
    } else {
      b.hp = 18 + depth * 3;
      b.speed = 100;
      b.affix = "shielded";
      b.shield = 6;
      b.type = "collector";
      b.touchDmg = 2;
      b.size = 1.6;
    }
    b.maxHp = b.hp;
    return b;
  };

  // Ghost stacks (stealth traits): quieter pulls, later notice.
  C.noiseRadius = function () {
    return 300 * (C.G.alertMult || 1) * Math.max(0.4, 1 - 0.15 * (C.G.p.ghost || 0));
  };
  C.noticeMult = function () {
    return Math.max(0.5, 1 - 0.1 * (C.G.p.ghost || 0));
  };

  C.hasAffix = function (gd, name) {
    return gd.affix === name || gd.affix2 === name;
  };

  // Rank director: weighted type pool by threat/danger. Unique supports
  // (medic/captain/handler) and the warlord are capped per room.
  // Returned pool is [type, weight] pairs (exposed for tests).
  C.guardPool = function (room, danger) {
    const T = C.G.threat;
    const has = t => room.guards.some(g => g.type === t);
    const pool = [["guard", 10]];
    if (danger >= 2 || T >= 1) pool.push(["pitboss", 4]);
    if (T >= 1) pool.push(["bruiser", 3]);
    if (T >= 2) { pool.push(["stalker", 3]); pool.push(["enforcer", 3]); }
    if (T >= 3) {
      pool.push(["hexer", 2]);
      if (!has("medic")) pool.push(["medic", 1]);
    }
    if (T >= 4) {
      if (!has("captain")) pool.push(["captain", 1]);
      if (!has("handler")) pool.push(["handler", 1]);
    }
    if (T >= 5 && !room.guards.some(g => g.type === "warlord" || g.type === "collector")) {
      pool.push(["warlord", 1]);
    }
    return pool;
  };

  C.pickGuardType = function (room, danger) {
    const pool = C.guardPool(room, danger);
    let tot = 0;
    for (const [, w] of pool) tot += w;
    let r = Math.random() * tot;
    for (const [t, w] of pool) {
      r -= w;
      if (r <= 0) return t;
    }
    return "guard";
  };

  // Kit table: each rank is a trait/ability/skill/item/familiar-style combo.
  // bruiser = tough + heavy hands; stalker = swift + charge; hexer = ranged
  // elemental caster; medic = cowardly healer; captain = aura buffer;
  // handler = cowardly summoner; hound = fast pet; warlord = miniboss.
  C.makeGuard = function (room, danger, forceElite) {
    const th = C.G.threat;
    const type = forceElite ? "enforcer" : C.pickGuardType(room, danger);
    const KITS = {
      guard:    { hp: 2, spd: 118, sight: 215, touch: 1 },
      pitboss:  { hp: 3, spd: 150, sight: 230, touch: 1 },
      bruiser:  { hp: 6, spd: 100, sight: 200, touch: 2 },
      stalker:  { hp: 3, spd: 175, sight: 240, touch: 1, affix: "charger" },
      enforcer: { hp: 4, spd: 118, sight: 260, touch: 1, ranged: true },
      hexer:    { hp: 4, spd: 110, sight: 280, touch: 1, ranged: true, affix: "elemental" },
      medic:    { hp: 4, spd: 105, sight: 200, touch: 1, support: true },
      captain:  { hp: 10, spd: 115, sight: 240, touch: 1, support: true },
      handler:  { hp: 6, spd: 120, sight: 240, touch: 1, support: true },
      hound:    { hp: 2, spd: 190, sight: 240, touch: 1, size: 0.7 },
      warlord:  { hp: 25, spd: 120, sight: 999, touch: 2, affix: "charger", ranged: false },
    };
    const kit = KITS[type] || KITS.guard;
    const hp = kit.hp + (type === "bruiser" || type === "captain"
      ? Math.floor(danger / 2) : type === "warlord" ? room.depth * 4 : Math.floor(danger / 3));
    // Threat-gated affixes for combat ranks (fixed kits keep their own).
    let affix = kit.affix || null, affix2 = null;
    let shield = 0, element = null;
    if (type === "hexer") element = ["fire", "frost", "venom"][Math.floor(Math.random() * 3)];
    if (type === "warlord") shield = 8;
    const affixable = ["guard", "pitboss", "bruiser", "stalker", "enforcer"].includes(type);
    if (!affix && affixable) {
      if (th >= 4 && Math.random() < 0.25) {
        affix = "shielded"; shield = 3 + Math.floor(danger);
      } else if (th >= 3 && Math.random() < 0.3) {
        affix = "elemental"; element = Math.random() < 0.5 ? "fire" : "frost";
      } else if (th >= 2 && Math.random() < 0.3) {
        affix = "charger";
      }
    }
    // Threat 4+: combat ranks double up.
    if (th >= 4 && affix && (affixable || type === "hexer") && Math.random() < 0.3) {
      const seconds = affix === "elemental" ? ["charger", "shielded"] : ["charger", "shielded", "elemental"];
      affix2 = seconds[Math.floor(Math.random() * seconds.length)];
      if (affix2 === "shielded") shield += 3;
      if (affix2 === "elemental" && !element) element = Math.random() < 0.5 ? "fire" : "frost";
    }
    return {
      x: C.WALL + 60 + Math.random() * (C.W - C.WALL * 2 - 120),
      y: C.WALL + 110 + Math.random() * (C.H - C.WALL * 2 - 220),
      hp, maxHp: hp,
      speed: (kit.spd + danger * 6 + th * 7) *
        (((C.G && C.G.mutator && C.G.mutator.guardSpeed) || 1)),
      sight: kit.sight + danger * 8, atkCd: 0, chase: false,
      ranged: !!kit.ranged, type,
      touchDmg: kit.touch, size: kit.size || 1,
      statuses: {}, affix, affix2, shield, element,
      teleT: 0, dashT: 0, dashCd: 2, dashDx: 0, dashDy: 0,
      healCd: 0, sumCd: 3, rallyCd: 4, phase: Math.random(), facing: 0,
      // Stealth state: guards wander until they see or hear you.
      state: "patrol", lostT: 0, searchT: 0, target: null, wp: null, wpT: 0,
    };
  };

  C.onEnterRoom = function () {
    const room = C.curRoom();
    C.G.maxDepth = Math.max(C.G.maxDepth || 0, room.depth);
    // Arrival grace: a beat of invulnerability to read the room.
    C.G.p.inv = Math.max(C.G.p.inv, 0.75);
    C.projs.length = 0;
    C.floaters.length = 0;
    if (room.kind === "lounge" && !room._rested) {
      room._rested = true;
      C.G.p.hp = Math.min(C.G.p.maxHp, C.G.p.hp + 1);
      C.showCard("🛋 Lounge", "You catch your breath: +1 HP. One comped rest per floor.", "", 2600);
    }
    if (room.vault && C.G.floor >= 2 && !room.bossSpawned) {
      room.bossSpawned = true;
      if (Math.random() < 0.3) {
        room.guards.push(C.makeBoss(room, room.danger, room.depth, "roller"));
        C.showCard("🎲 HIGH ROLLER",
          "The vault's champion. Fast, rich, and rude: kill it for a shower.", "", 3000);
      }
    }
    // The elevator is warded while its floor boss lives.
    if (room.kind === "exit" && C.G.floor >= 2 && !room.bossSpawned) {
      room.bossSpawned = true;
      const bossKind = C.floorBossKind(C.G.floor);
      room.guards.push(C.makeBoss(room, room.danger, room.depth, bossKind));
      C.showCard({ roller: "🎲 HIGH ROLLER", collector: "💀 DEBT COLLECTOR",
        house: "🏛 THE HOUSE" }[bossKind] || "FLOOR BOSS",
        "It holds the elevator key. Kill it to leave the floor.", "", 3000);
    }
    if (!room._seen) {
      room._seen = true;
      const KINDS = { entry: "Lobby", hall: "Slots hall", gacha: "Gacha lounge",
        vault: "★ VAULT ★", exit: "⬆ ELEVATOR", lounge: "Lounge",
        shop: "🛒 Chip cage", security: "👁 Security office",
        table: "🃏 Blackjack table", event: "🔮 Back-room event" };
      const tiers = [...new Set(room.machines.map(m => m.tier))].join(", ");
      C.showCard("F" + C.G.floor + " · " + (KINDS[room.kind] || "Casino") +
        " · depth " + room.depth + " · danger " + room.danger.toFixed(1),
        room.kind === "exit"
          ? "The way up. " + (C.exitBossAlive(room) ? "The boss holds the key." : "Step on the gold pad, press E.")
          : room.kind === "shop" ? "Four offers, cash only. Press E at the counter."
          : room.kind === "security" ? "Console at the centre: one free score per floor."
          : room.kind === "table" ? "Press E at the table: blackjack, coins on the line."
          : room.kind === "event" ? "An altar of strange offers: E to hear it out."
          : room.vault ? "Top-tier machines, skeleton crew. Grab it all, loudly."
          : room.machines.length + " machines (" + tiers + "). " + room.guards.length + " guards on floor.",
        room.depth >= 4 ? "Platinum+ country. Watch the timer." : "", 2600);
    }
    C.updateHud();
    if (C.saveRun) C.saveRun();
  };

  // ---- floor elevator ----------------------------------------------------
  C.tryElevator = function () {
    const room = C.curRoom();
    if (room.kind !== "exit" || C.G.over || C.G.title || C.G.victory) return false;
    const pad = C.elevatorPos();
    if (Math.hypot(C.G.p.x - pad.x, C.G.p.y - pad.y) > 70) return false;
    if (C.exitBossAlive(room)) {
      C.showCard("Elevator warded", "The floor boss still holds the key. Kill it first.", "", 2200);
      return true;
    }
    C.takeElevator();
    return true;
  };

  C.takeElevator = function () {
    const G = C.G;
    if (G.floor >= C.FLOORS) { C.winRun(); return; }
    const coins = Math.round((80 + G.floor * 50) * C.coinMult());
    const tickets = ["gold", G.floor >= 2 ? "platinum" : "silver"];
    G.p.coins += coins;
    for (const tk of tickets) G.p.tickets[tk] = (G.p.tickets[tk] || 0) + 1;
    G.p.hp = Math.min(G.p.maxHp, G.p.hp + 1);
    G.flash = 0.5; // transition flash
    if (C.audio.elevator) C.audio.elevator();
    G.floor++;
    C.newFloor();
    G.roomX = 0; G.roomY = 0;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 60;
    G.p.inv = Math.max(G.p.inv, 1.2);
    C.projs.length = 0;
    C.onEnterRoom();
    const mut = G.mutator;
    C.showCard("⬆ Floor " + G.floor + (G.floor === C.FLOORS ? " · PENTHOUSE" : ""),
      "A fresh board. " + (G.floor >= 2
        ? "The elevator is guarded now." : "Find the gold elevator in the far corner.") +
      (mut ? " " + (mut.good ? "★ " : "⚠ ") + mut.label + ": " + mut.desc + "." : ""),
      "+" + coins + " coins, " + tickets.join(" + ") + " tickets, +1 HP.", 4000);
    C.updateHud();
  };

  C.winRun = function () {
    const G = C.G;
    if (G.won || G.over) return;
    G.won = true; G.victory = true;
    C.saveBest(G.maxDepth || 0, G.t, G.kills);
    C.ui.victoryTitle.textContent = "🏆 You escape the Chaos Casino";
    C.ui.victoryBody.textContent =
      "Five floors, soul intact. " + C.fmtTime(G.t) + " survived · " + G.kills +
      " kills · " + G.pulls + " pulls · " + G.prizeLog.length + " prizes · " +
      G.p.coins + " coins left on the table.";
    C.ui.victory.classList.remove("hide");
    C.audio.jackpot();
    C.updateHud();
  };

  C.continueEndless = function () {
    const G = C.G;
    if (!G || !G.victory) return;
    G.victory = false;
    if (C.resetInputEdges) C.resetInputEdges();
    C.ui.victory.classList.add("hide");
    G.floor++;
    C.newFloor();
    G.roomX = 0; G.roomY = 0;
    G.p.x = C.W / 2; G.p.y = C.H / 2 + 60;
    G.p.inv = Math.max(G.p.inv, 1.2);
    C.onEnterRoom();
    C.showCard("🎲 Endless: floor " + G.floor,
      "The house never closes. Danger keeps climbing, machines keep improving.", "", 3200);
    C.updateHud();
  };

  C.retireRun = function () {
    const G = C.G;
    if (!G || !G.victory) return;
    G.victory = false; G.retired = true;
    C.ui.victory.classList.add("hide");
    C.die();
  };
})(window.Casino);

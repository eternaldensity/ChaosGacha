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

function boot() {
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

    exit.guards = exit.guards.filter(g => g.type !== "collector" && g.type !== "roller");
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
      g.type !== "collector" && g.type !== "roller");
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
    dbg.tap("e");
    ok("casino: E starts a machine pull", !!m.pull);
    // Step away so the loot magnet doesn't scoop the drop mid-test.
    G.p.x = C.W / 2; G.p.y = C.H / 2;
    for (let i = 0; i < 300 && m.pull; i++) dbg.update(1 / 60);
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

    dom.window.close();
  } finally {
    server.kill();
  }
  console.log(failures ? `${failures} FAILURES` : "ALL PASS");
  process.exit(failures ? 1 : 0);
})();

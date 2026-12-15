"use strict";
/* Chaos Tree generator port (tools/generate_tree.py). Same structure and
 * rules; the seeded RNG differs from CPython's, so equal seeds do not give
 * bit-identical trees to the Python tool, but output is deterministic inside
 * this app and uses the identical JSON node/edge shape. */
window.ChaosGen = (function () {
  const R = window.ChaosRng;

  const DEFAULTS = {
    layout: "random", // random | mesh | mesh-shells
    radius: 10.0, innerFraction: 0.12, distanceVariance: 0.05,
    clustering: 0.3, clusters: 3,
    degreeDist: "poisson", meanDegree: 2.5, degreeMin: 1, degreeMax: null,
    rejoinBias: 0.7, linkFalloff: 4.0, maxLinkDistance: 0.6,
    localLinkDistance: 0.25,
    meshSpacing: 0, meshFill: 0.6, meshDegreeCap: 6,
    shellBucketWidth: 0.75, shellMix: 0.15, shellMixReach: 1,
    shellMinThickness: 0.5, shellSplitFronts: 10, shellOutward: 0.6,
    shellTagCohesion: 0, shellThemeMemory: 0, shellThemeDecay: 0.75,
    shellSourceWeight: 0,
    rootLinks: 3, rootMinSep: null, // null = 0.35x outermost radius
    connect: true
  };

  function unitSphere(rng) {
    const z = rng.range(-1, 1), th = rng.range(0, 2 * Math.PI);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return [r * Math.cos(th), r * Math.sin(th), z];
  }

  function norm3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  function dist3(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  function sampleDegree(rng, dist, mean, dmin, dmax) {
    let d;
    if (dist === "constant") d = Math.round(mean);
    else if (dist === "powerlaw") {
      const u = rng.random(), span = Math.max(1, dmax - dmin);
      d = dmin + Math.floor(span * Math.pow(1 - u, 2));
    } else d = R.poisson(rng, mean);
    return Math.max(dmin, Math.min(dmax, d));
  }

  function entryTags(e) {
    return e.tags || e.tg || [];
  }

  function filterEntries(entries, opts) {
    const files = opts.files && opts.files.length ? opts.files
      : ["skill", "trait", "familiar", "item", "ability"];
    const wantTags = opts.tag ? [opts.tag]
      : Array.isArray(opts.tags) && opts.tags.length ? opts.tags : null;
    const wantLow = wantTags ? wantTags.map(t => String(t).toLowerCase()) : null;
    const notTags = Array.isArray(opts.notTags)
      ? opts.notTags.map(t => String(t).toLowerCase()).filter(Boolean) : [];
    return entries.filter(e => {
      if (!files.includes(e.f)) return false;
      if (e.t === "gacha" && !opts.includeGachaOnly) return false;
      if (!opts.includeNsfw && e.nsfw) return false;
      if (!opts.includeNoncon && e.noncon) return false;
      if (opts.rarityMin != null && e.r < opts.rarityMin) return false;
      if (opts.rarityMax != null && e.r > opts.rarityMax) return false;
      if (opts.sources && opts.sources.length && !opts.sources.includes(e.s)) return false;
      if (wantLow) {
        const et = entryTags(e).map(t => String(t).toLowerCase());
        for (const w of wantLow) if (!et.includes(w)) return false;
      }
      if (notTags.length) {
        const et = entryTags(e).map(t => String(t).toLowerCase());
        for (const t of notTags) if (et.includes(t)) return false;
      }
      return true;
    });
  }

  function makeNode(item, id, site) {
    return {
      id, file: item.f, number: item.n, name: item.name,
      rarity: item.r, source: item.s, tag: item.t, description: item.d,
      meta: (item.m || []).slice(),
      tags: entryTags(item).slice(),
      ...(item.nsfw ? { nsfw: true } : {}),
      ...(item.noncon ? { noncon: true } : {}),
      ...(item.tech ? { tech: true } : {}),
      pos: site.pos.map(c => Math.round(c * 1e6) / 1e6),
      r: Math.round(site.r * 1e6) / 1e6
    };
  }

  // ------------------------------------------------------------- mesh --
  // Vertices of the tetrahedral-octahedral honeycomb (FCC lattice): nearest
  // neighbours span equilateral tetrahedra, so linking them gives the mesh.
  function fccOffsets() {
    const out = [];
    for (let p = 0; p < 3; p++) {
      const q = (p + 1) % 3;
      for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
        const off = [0, 0, 0];
        off[p] = s1; off[q] = s2;
        out.push(off);
      }
    }
    return out;
  }
  const FCC_OFFSETS = fccOffsets();

  function fccSites(radius, spacing) {
    const a = spacing / Math.SQRT2;
    const m = Math.ceil(radius / a) + 1;
    const sites = [], index = new Map();
    for (let i = -m; i <= m; i++) {
      for (let j = -m; j <= m; j++) {
        for (let k = -m; k <= m; k++) {
          if ((i + j + k) % 2) continue;
          const x = i * a, y = j * a, z = k * a;
          if (x * x + y * y + z * z > radius * radius) continue;
          if (i === 0 && j === 0 && k === 0) continue; // root sits here
          index.set(`${i},${j},${k}`, sites.length);
          sites.push({ pos: [x, y, z], r: Math.hypot(x, y, z) });
        }
      }
    }
    const neighbours = sites.map(() => []);
    for (const [key, si] of index) {
      const [i, j, k] = key.split(",").map(Number);
      for (const [di, dj, dk] of FCC_OFFSETS) {
        const sj = index.get(`${i + di},${j + dj},${k + dk}`);
        if (sj != null) neighbours[si].push(sj);
      }
    }
    return { sites, neighbours };
  }

  function meshSites(radius, n, P) {
    const fill = Math.max(0.05, Math.min(1, P.meshFill));
    const volume = 4 / 3 * Math.PI * radius * radius * radius;
    let spacing = P.meshSpacing || 0;
    const explicit = spacing > 0;
    // FCC density is sqrt(2)/spacing^3, so n/fill sites need this spacing.
    if (!explicit) spacing = Math.pow(Math.SQRT2 * volume * fill / n, 1 / 3);
    let res = fccSites(radius, spacing);
    while (res.sites.length < n) {
      if (explicit) {
        throw new Error(`mesh spacing ${spacing} leaves ${res.sites.length} ` +
          `sites for ${n} entries; use a smaller spacing`);
      }
      spacing *= 0.95;
      res = fccSites(radius, spacing);
    }
    return { spacing, sites: res.sites, neighbours: res.neighbours };
  }

  function meshEdges(nodes, nodeSite, neighbours, P, rng) {
    const n = nodes.length;
    const cap = P.meshDegreeCap || 12;
    const occ = new Map();
    nodeSite.forEach((si, idx) => occ.set(si, idx));
    const pairs = [];
    for (let si = 0; si < neighbours.length; si++) {
      for (const sj of neighbours[si]) if (sj > si) pairs.push([si, sj]);
    }
    rng.shuffle(pairs);
    const adj = nodes.map(() => new Set());
    const edges = [];
    for (const [si, sj] of pairs) {
      const a = occ.get(si), b = occ.get(sj);
      if (a == null || b == null || a === b) continue;
      if (adj[a].size >= cap || adj[b].size >= cap) continue;
      edges.push({ a, b, d: Math.round(dist3(nodes[a].pos, nodes[b].pos) * 1e6) / 1e6 });
      adj[a].add(b); adj[b].add(a);
    }
    if (!P.connect || n <= 1) return { edges, adj };

    const parent = nodes.map((_, i) => i);
    const find = x => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
    for (const e of edges) union(e.a, e.b);
    while (new Set(nodes.map((_, i) => find(i))).size > 1) {
      const sizes = new Map();
      for (let i = 0; i < n; i++) sizes.set(find(i), (sizes.get(find(i)) || 0) + 1);
      let target = null, best = Infinity;
      for (const [k, c] of sizes) if (c < best) { best = c; target = k; }
      const seen = new Map(), queue = [];
      for (let i = 0; i < n; i++) {
        if (find(i) !== target || seen.has(nodeSite[i])) continue;
        seen.set(nodeSite[i], i); queue.push(nodeSite[i]);
      }
      let hit = null;
      for (let qi = 0; qi < queue.length && !hit; qi++) {
        const v = queue[qi], origin = seen.get(v);
        for (const w of neighbours[v]) {
          if (seen.has(w)) continue;
          seen.set(w, origin);
          const b = occ.get(w);
          if (b != null && find(b) !== target) { hit = [origin, b]; break; }
          queue.push(w);
        }
      }
      if (!hit) break;
      const [a, b] = hit;
      edges.push({ a, b, d: Math.round(dist3(nodes[a].pos, nodes[b].pos) * 1e6) / 1e6, bridge: true });
      adj[a].add(b); adj[b].add(a);
      union(a, b);
    }
    return { edges, adj };
  }

  // Rarity rank onto mesh radius rank: a uniform lattice has little volume
  // near the centre, so absolute rarity shells would overflow outward.
  function meshLayout(items, P, rng, onStep) {
    const n = items.length, radius = P.radius, inner = P.innerFraction;
    const rmin = Math.min(...items.map(i => i.r));
    const rmax = Math.max(...items.map(i => i.r));
    const span = (rmax - rmin) || 1;
    const { sites, neighbours } = meshSites(radius, n, P);
    const targets = items.map(it => {
      let t = radius * (inner + (1 - inner) * ((it.r - rmin) / span));
      if (P.distanceVariance > 0) t += rng.gauss() * P.distanceVariance * radius;
      return t;
    });
    const tie = items.map(() => rng.random());
    const entryOrder = items.map((_, i) => i)
      .sort((a, b) => (targets[a] - targets[b]) || (tie[a] - tie[b]));
    const siteOrder = sites.map((_, i) => i)
      .sort((a, b) => (sites[a].r - sites[b].r) || (a - b));
    const siteOf = new Array(n);
    entryOrder.forEach((idx, rank) => {
      const pos = rank * (siteOrder.length - 1) / Math.max(1, n - 1);
      siteOf[idx] = siteOrder[Math.round(pos)];
    });
    const nodes = items.map((item, idx) => makeNode(item, idx, sites[siteOf[idx]]));
    if (onStep) onStep(0.7, "linking mesh");
    const { edges } = meshEdges(nodes, siteOf, neighbours, P, rng);
    return { nodes, edges };
  }

  // k random distinct elements without shuffling the whole array.
  function sampleK(rng, arr, k) {
    if (k >= arr.length) return arr.slice();
    const out = [], used = new Set();
    while (out.length < k) {
      const i = rng.int(arr.length);
      if (used.has(i)) continue;
      used.add(i);
      out.push(arr[i]);
    }
    return out;
  }

  function splitBranch(branch, sites, rng) {
    const fronts = [...branch.fronts];
    if (fronts.length < 2) {
      return { sites: new Set(branch.sites), fronts: new Set(),
        theme: new Map(branch.theme || []) };
    }
    const cen = [0, 0, 0];
    for (const s of fronts) for (let k = 0; k < 3; k++) cen[k] += sites[s].pos[k] / fronts.length;
    const axis = norm3([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]);
    const side = s => (sites[s].pos[0] - cen[0]) * axis[0]
      + (sites[s].pos[1] - cen[1]) * axis[1]
      + (sites[s].pos[2] - cen[2]) * axis[2] >= 0;
    let leftF = new Set(fronts.filter(side));
    let rightF = new Set(fronts.filter(s => !side(s)));
    if (!leftF.size || !rightF.size) {
      rng.shuffle(fronts);
      const half = Math.floor(fronts.length / 2);
      leftF = new Set(fronts.slice(0, half));
      rightF = new Set(fronts.slice(half));
    }
    const leftS = new Set([...branch.sites].filter(side));
    const rightS = new Set([...branch.sites].filter(s => !side(s)));
    branch.fronts = leftF;
    branch.sites = leftS;
    return { fronts: rightF, sites: rightS, theme: new Map(branch.theme || []) };
  }

  // Buckets by rarity (intermixed), then grows each bucket as a shell of
  // branching clumps: branches split when their frontier gets wide, leaving
  // holes between them instead of thinning out homogeneously.
  function shellLayout(items, P, rng, onStep) {
    const n = items.length, radius = P.radius;
    const rmin = Math.min(...items.map(i => i.r));
    const rmax = Math.max(...items.map(i => i.r));
    const { sites, neighbours, spacing } = meshSites(radius, n, P);
    const fill = Math.max(0.05, Math.min(1, P.meshFill));

    // --- bucket by rarity, then intermix neighbouring buckets ---
    const width = Math.max(1e-6, P.shellBucketWidth);
    const buckets = new Map();
    items.forEach((it, idx) => {
      const b = Math.floor((it.r - rmin) / width);
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(idx);
    });
    let lo = Infinity, hi = -Infinity;
    for (const b of buckets.keys()) { lo = Math.min(lo, b); hi = Math.max(hi, b); }
    const mix = Math.max(0, Math.min(1, P.shellMix));
    const reach = Math.max(0, Math.floor(P.shellMixReach));
    if (mix > 0 && reach > 0 && buckets.size > 1) {
      const moved = new Map();
      for (const b of [...buckets.keys()].sort((x, y) => x - y)) {
        const keep = [];
        for (const idx of buckets.get(b)) {
          const nb = Math.max(lo, Math.min(hi, b + rng.int(2 * reach + 1) - reach));
          if (nb !== b && rng.random() < mix) {
            if (!moved.has(nb)) moved.set(nb, []);
            moved.get(nb).push(idx);
          } else keep.push(idx);
        }
        buckets.set(b, keep);
      }
      for (const [b, extra] of moved) {
        if (!buckets.has(b)) buckets.set(b, []);
        buckets.get(b).push(...extra);
      }
    }
    const queue = [...buckets.keys()].sort((x, y) => x - y)
      .map(b => buckets.get(b)).filter(l => l.length);

    // --- grow shells outward ---
    const occupied = new Map();
    const nodeSite = new Array(n);
    let branches = [], pending = [], r0 = 0;
    const outward = Math.max(0, P.shellOutward);
    const splitAt = Math.max(2, P.shellSplitFronts);
    const minT = Math.max(0.25 * spacing, P.shellMinThickness);
    const cohesion = Math.max(0, Math.min(1, P.shellTagCohesion));
    const themeMem = Math.max(0, Math.min(1, P.shellThemeMemory));
    const themeDecay = Math.max(0, Math.min(1, P.shellThemeDecay));
    const srcWeight = Math.max(0, P.shellSourceWeight);
    const entryTagsLow = items.map(it =>
      new Set(entryTags(it).map(t => String(t).toLowerCase())));
    const entrySource = items.map(it => it.s || "");
    const sitesByR = sites.map((_, i) => i)
      .sort((a, b) => (sites[a].r - sites[b].r) || (a - b));
    const shellSites = t => {
      const out = new Set();
      sites.forEach((s, si) => {
        if (s.r >= r0 && s.r < r0 + t && !occupied.has(si)) out.add(si);
      });
      return out;
    };

    for (const bucket of queue) {
      let todo = pending.concat(bucket);
      pending = [];
      const pool = todo.slice();
      if (!todo.length) continue;
      if (r0 >= radius) { pending = todo; continue; }
      // thickness: enough for the bucket at the fill target, never thinner
      // than the minimum
      const need = Math.max(1, Math.ceil(todo.length / fill));
      let t = minT, seen = 0;
      for (const si of sitesByR) {
        if (occupied.has(si) || sites[si].r < r0) continue;
        if (++seen >= need) { t = Math.max(t, sites[si].r - r0 + 1e-6); break; }
      }
      t = Math.min(t, radius - r0);
      let shell = shellSites(t);
      if (!shell.size) {
        let nxt = null;
        for (const s of sites) if (!occupied.has(s) && s.r >= r0 && (nxt === null || s.r < nxt)) nxt = s.r;
        if (nxt !== null) { t = Math.max(t, nxt - r0 + 1e-6); shell = shellSites(t); }
      }
      if (!shell.size) { pending = todo; continue; } // everything ahead is occupied

      // attach surviving branches to this shell
      const alive = [];
      for (const br of branches) {
        const fronts = new Set();
        for (const s of br.sites) {
          for (const c of neighbours[s]) if (shell.has(c) && !occupied.has(c)) fronts.add(c);
        }
        if (fronts.size) { br.fronts = fronts; alive.push(br); }
      }
      branches = alive;
      if (!branches.length) {
        let seed = null;
        for (const si of shell) {
          if (seed === null || sites[si].r < sites[seed].r
            || (sites[si].r === sites[seed].r && si < seed)) seed = si;
        }
        branches = [{ sites: new Set(), fronts: new Set([seed]), theme: new Map() }];
      }
      if (themeMem > 0) { // age the memory so recent tags dominate
        for (const br of branches) {
          for (const [k, v] of br.theme) br.theme.set(k, v * themeDecay);
        }
      }

      // subdivide wide branches so clumps split as they grow
      while (branches.length < todo.length) {
        let fat = branches[0];
        for (const br of branches) if (br.fronts.size > fat.fronts.size) fat = br;
        if (fat.fronts.size < 2 * splitAt) break;
        branches.push(splitBranch(fat, sites, rng));
      }

      // grow nodes, picking branches and fronts in proportion to frontier
      let placed = 0;
      while (placed < todo.length && branches.length) {
        let total = 0;
        for (const br of branches) total += br.fronts.size;
        if (!total) break;
        let pick = rng.random() * total, acc = 0, br = branches[branches.length - 1];
        for (const cand of branches) {
          acc += cand.fronts.size;
          if (acc >= pick) { br = cand; break; }
        }
        const f = rng.pick([...br.fronts]);
        if (occupied.has(f)) { br.fronts.delete(f); continue; }
        const opts = neighbours[f].filter(c => shell.has(c) && !occupied.has(c));
        if (!opts.length) { br.fronts.delete(f); continue; }
        const w = opts.map(c => Math.exp(outward * (sites[c].r - sites[f].r) / spacing));
        let tot = 0;
        for (const x of w) tot += x;
        let p2 = rng.random() * tot, a2 = 0, c = opts[opts.length - 1];
        for (let q = 0; q < opts.length; q++) {
          a2 += w[q];
          if (a2 >= p2) { c = opts[q]; break; }
        }
        // pick which entry fills this site: with tag cohesion, prefer
        // entries whose tags match the clump's already-placed neighbours
        let idx;
        if (cohesion > 0 && pool.length > 1) {
          const nb = [];
          for (const x of neighbours[c]) {
            const j = occupied.get(x);
            if (j != null) nb.push(j);
          }
          const nbTags = nb.map(j => entryTagsLow[j]);
          const cands = sampleK(rng, pool, Math.min(32, pool.length));
          const theme = br.theme || new Map();
          if (nbTags.length || (themeMem > 0 && theme.size)) {
            let tnorm = 0;
            for (const v of theme.values()) tnorm += v * v;
            tnorm = Math.sqrt(tnorm);
            const scores = cands.map(ci => {
              const tg = entryTagsLow[ci];
              if (!tg.size && !srcWeight) return 0;
              let nbr = 0;
              if (nb.length) {
                for (let q = 0; q < nb.length; q++) {
                  const nt = nbTags[q];
                  if (tg.size && nt.size) {
                    let inter = 0;
                    for (const tg1 of tg) if (nt.has(tg1)) inter++;
                    nbr += inter / Math.sqrt(tg.size * nt.size);
                  }
                  if (srcWeight && entrySource[ci] === entrySource[nb[q]]) nbr += srcWeight;
                }
                nbr /= nb.length;
              }
              let th = 0;
              if (tnorm) {
                let sc = 0;
                for (const tg1 of tg) sc += theme.get(tg1) || 0;
                th = sc / (Math.sqrt(tg.size) * tnorm);
              }
              return nbr + themeMem * th;
            });
            const w = scores.map(s => Math.exp(cohesion * 10 * s));
            let tot2 = 0;
            for (const x of w) tot2 += x;
            const pick2 = rng.random() * tot2;
            let acc2 = 0;
            idx = cands[cands.length - 1];
            for (let q = 0; q < cands.length; q++) {
              acc2 += w[q];
              if (acc2 >= pick2) { idx = cands[q]; break; }
            }
          } else {
            idx = cands[rng.int(cands.length)];
          }
          pool.splice(pool.indexOf(idx), 1);
        } else {
          idx = pool.shift();
        }
        placed++;
        occupied.set(c, idx);
        nodeSite[idx] = c;
        br.sites.add(c);
        if (themeMem > 0) {
          for (const tg of entryTagsLow[idx]) br.theme.set(tg, (br.theme.get(tg) || 0) + 1);
        }
        for (const x of neighbours[c]) if (shell.has(x) && !occupied.has(x)) br.fronts.add(x);
      }
      pending = pool;
      r0 += t;
      if (onStep) onStep(0.7 * Math.min(1, r0 / radius), "growing shells");
    }

    // spill into the outermost free holes, rarest entries at the largest
    // radii, staying attached to the tree
    if (pending.length) {
      const frontier = new Set();
      for (const s of occupied.keys()) for (const c of neighbours[s]) if (!occupied.has(c)) frontier.add(c);
      const free = [];
      for (let si = 0; si < sites.length; si++) if (!occupied.has(si)) free.push(si);
      free.sort((a, b) => (sites[b].r - sites[a].r) || (a - b));
      for (let p = pending.length - 1; p >= 0 && free.length; p--) {
        let c = null;
        for (const si of free) if (frontier.has(si)) { c = si; break; }
        if (c === null) c = free[0];
        free.splice(free.indexOf(c), 1);
        occupied.set(c, pending[p]);
        nodeSite[pending[p]] = c;
        frontier.delete(c);
        for (const x of neighbours[c]) if (!occupied.has(x)) frontier.add(x);
      }
    }

    const nodes = items.map((item, idx) => makeNode(item, idx, sites[nodeSite[idx]]));
    if (onStep) onStep(0.9, "linking mesh");
    const { edges } = meshEdges(nodes, nodeSite, neighbours, P, rng);
    return { nodes, edges };
  }

  // Synthetic origin root: link the nLinks nearest-to-centre nodes, spread
  // apart so the player starts with options in different directions.
  function addRoot(nodes, edges, P) {
    const real = nodes.map(nd => Object.assign({}, nd, { id: nd.id + 1 }));
    const outEdges = edges.map(e => {
      const o = { a: e.a + 1, b: e.b + 1, d: e.d };
      if (e.bridge) o.bridge = true;
      return o;
    });
    const nLinks = Math.max(1, Math.min(P.rootLinks || 3, real.length));
    const cands = real.slice().sort((a, b) => (a.r - b.r) || (a.id - b.id));
    const sep = P.rootMinSep != null ? P.rootMinSep
      : 0.35 * (cands.length ? cands[0].r : 1.0);
    const chosen = [];
    for (const nd of cands) {
      if (chosen.length >= nLinks) break;
      if (chosen.every(c => dist3(nd.pos, c.pos) >= sep)) chosen.push(nd);
    }
    for (const nd of cands) {
      if (chosen.length >= nLinks) break;
      if (chosen.every(c => c.id !== nd.id)) chosen.push(nd);
    }
    for (const nd of chosen) outEdges.push({ a: 0, b: nd.id, d: nd.r });
    const root = {
      id: 0, file: "__root__", number: 0, name: "Origin", rarity: 0.0,
      source: "System", tag: "both", meta: [], tags: [],
      description: "The Chaos Tree's root. Free to unlock; every other node costs to unlock.",
      pos: [0, 0, 0], r: 0.0
    };
    return { nodes: [root, ...real], edges: outEdges };
  }

  // onStep(frac, label) is called periodically so the UI can show progress.
  // Implemented synchronously in chunks via awaited slices.
  async function generate(entries, seed, params, opts, onStep) {
    const P = Object.assign({}, DEFAULTS, params || {});
    const rng = R.make(seed);
    let items = filterEntries(entries, opts || {});
    if (!items.length) throw new Error("no entries match the given filters");
    if (opts && opts.limit && opts.limit < items.length) {
      items = rng.sample(items, opts.limit);
    }
    const n = items.length;
    if (P.layout === "mesh" || P.layout === "mesh-shells") {
      const res = P.layout === "mesh"
        ? meshLayout(items, P, rng, onStep)
        : shellLayout(items, P, rng, onStep);
      if (onStep) onStep(1, "done");
      return addRoot(res.nodes, res.edges, P);
    }
    const radius = P.radius, inner = P.innerFraction;
    const rmin = Math.min(...items.map(i => i.r));
    const rmax = Math.max(...items.map(i => i.r));
    const span = (rmax - rmin) || 1.0;

    const anchors = [];
    for (let k = 0; k < Math.max(1, P.clusters); k++) anchors.push(unitSphere(rng));
    const cp = Math.max(0, Math.min(1, P.clustering));

    const nodes = [];
    for (let idx = 0; idx < n; idx++) {
      const item = items[idx];
      const t = (item.r - rmin) / span;
      let radial = radius * (inner + (1 - inner) * t);
      if (P.distanceVariance > 0) radial += rng.gauss() * P.distanceVariance * radius;
      radial = Math.max(radius * 0.05, Math.min(radius, radial));
      let d = unitSphere(rng);
      if (cp > 0 && rng.random() < cp) {
        const a = anchors[rng.int(anchors.length)];
        d = norm3([(1 - cp) * d[0] + cp * a[0],
                   (1 - cp) * d[1] + cp * a[1],
                   (1 - cp) * d[2] + cp * a[2]]);
      }
      nodes.push(makeNode(item, idx, {
        pos: [radial * d[0], radial * d[1], radial * d[2]], r: radial
      }));
      if (onStep && idx % 500 === 0) {
        onStep(idx / n * 0.35, "placing nodes");
        await new Promise(res => setTimeout(res, 0));
      }
    }

    const degMax = P.degreeMax || Math.min(n - 1, Math.max(2, Math.round(P.meanDegree * 6)));
    let targets = nodes.map(() => sampleDegree(rng, P.degreeDist, P.meanDegree, P.degreeMin, degMax));
    if (P.degreeMin > 0 && n > 1) targets = targets.map(t => Math.max(P.degreeMin, t));

    const maxd = P.maxLinkDistance * radius;
    // Local-first search mirroring the Python tool: gather candidates
    // inside a small radius, expanding toward the cap only while a node
    // finds nothing, so links stay local without stranding sparse nodes.
    let locald = (P.localLinkDistance != null ? P.localLinkDistance : 0.25) * radius;
    if (!(locald > 0)) locald = maxd > 0 ? maxd : radius;
    const falloff = Math.max(0, P.linkFalloff);
    const bias = Math.max(0, Math.min(1, P.rejoinBias));
    const adj = nodes.map(() => new Set());
    const edges = [];

    const parent = nodes.map((_, i) => i);
    function find(x) {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    }
    function union(a, b) {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    }

    const cell = locald;
    const grid = new Map();
    nodes.forEach((nd, i) => {
      const key = gridKey(nd.pos, cell);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(i);
    });
    function gridKey(p, c) {
      return Math.floor(p[0] / c) + "," + Math.floor(p[1] / c) + "," + Math.floor(p[2] / c);
    }
    function candidates(a, radius) {
      const rings = Math.max(1, Math.ceil(radius / cell));
      const p = nodes[a].pos;
      const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
      const out = [];
      for (let dx = -rings; dx <= rings; dx++) for (let dy = -rings; dy <= rings; dy++) for (let dz = -rings; dz <= rings; dz++) {
        const cellNodes = grid.get((cx + dx) + "," + (cy + dy) + "," + (cz + dz));
        if (!cellNodes) continue;
        for (const b of cellNodes) {
          if (b === a || adj[a].has(b)) continue;
          const d = dist3(nodes[a].pos, nodes[b].pos);
          if (d <= radius) out.push([b, d]);
        }
      }
      return out;
    }

    const order = rng.shuffle(nodes.map((_, i) => i));
    let done = 0;
    for (const a of order) {
      let radius = maxd > 0 ? Math.min(locald, maxd) : locald;
      while (adj[a].size < targets[a]) {
        const cands = candidates(a, radius);
        if (!cands.length) {
          if (maxd > 0 && radius < maxd) { radius = Math.min(maxd, radius * 1.5); continue; }
          break;
        }
        const denom = maxd > 0 ? maxd : radius;
        const scores = cands.map(([b, d]) => {
          let s = falloff > 0 ? Math.pow(1.0 - d / denom, falloff) : 1.0;
          if (bias > 0 && find(a) === find(b)) s *= (1.0 - bias);
          return Math.max(0, s);
        });
        const total = scores.reduce((x, y) => x + y, 0);
        if (total <= 0) break;
        const pick = rng.random() * total;
        let acc = 0, chosen = cands[cands.length - 1][0];
        for (let i = 0; i < cands.length; i++) {
          acc += scores[i];
          if (acc >= pick) { chosen = cands[i][0]; break; }
        }
        edges.push({ a, b: chosen, d: Math.round(dist3(nodes[a].pos, nodes[chosen].pos) * 1e6) / 1e6 });
        adj[a].add(chosen); adj[chosen].add(a);
        union(a, chosen);
      }
      done++;
      if (onStep && done % 500 === 0) {
        onStep(0.35 + done / n * 0.55, "linking nodes");
        await new Promise(res => setTimeout(res, 0));
      }
    }

    if (P.connect && n > 1) {
      // Cross-component search runs at the full cap: components are beyond
      // local reach, so the rare long bridges legitimately come from here.
      const span = maxd > 0 ? maxd : locald;
      let comp = new Set(nodes.map((_, i) => find(i)));
      while (comp.size > 1) {
        let best = null;
        for (let a = 0; a < n; a++) {
          for (const [b, d] of candidates(a, span)) {
            if (find(a) === find(b)) continue;
            if (!best || d < best[0]) best = [d, a, b];
          }
        }
        if (!best) {
          const reps = new Map();
          for (let i = 0; i < n; i++) if (!reps.has(find(i))) reps.set(find(i), i);
          const rlist = [...reps.values()];
          for (let i = 0; i < rlist.length; i++) for (let j = i + 1; j < rlist.length; j++) {
            const d = dist3(nodes[rlist[i]].pos, nodes[rlist[j]].pos);
            if (!best || d < best[0]) best = [d, rlist[i], rlist[j]];
          }
        }
        if (!best) break;
        const [, a, b] = best;
        edges.push({ a, b, d: Math.round(best[0] * 1e6) / 1e6, bridge: true });
        adj[a].add(b); adj[b].add(a);
        union(a, b);
        comp = new Set(nodes.map((_, i) => find(i)));
      }
    }

    if (onStep) onStep(1, "done");
    return addRoot(nodes, edges, P);
  }

  // Build the runtime structure the engine/UI use. Accepts either generator
  // output or an imported Python tree JSON ({nodes, edges}).
  function buildRuntime(payload) {
    const nodes = payload.nodes, byId = {};
    const adj = {};
    for (const nd of nodes) { byId[nd.id] = nd; adj[nd.id] = new Set(); }
    for (const e of payload.edges) {
      if (byId[e.a] == null || byId[e.b] == null) continue;
      adj[e.a].add(e.b); adj[e.b].add(e.a);
    }
    return { nodes, byId, adj, edges: payload.edges };
  }

  return { DEFAULTS, filterEntries, generate, buildRuntime };
})();

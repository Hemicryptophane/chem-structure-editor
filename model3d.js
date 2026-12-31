// =========================================================
// 立体モデル（ボール＆スティック／スフィア）
// 構造式から 3D の座標を作り、実際の原子の大きさ（ファンデルワールス半径）で描く。
//  - ふつうの有機分子: OpenChemLib の配座生成と MMFF94 力場で 3D 座標を作る（水素も付く）
//  - ホウ素クラスターなど OpenChemLib が扱えないもの: 結合の長さと角度に合うように
//    ばねのように動かして形を整える（簡易）
// =========================================================
const Model3D = (() => {
  // 原子の色（Jmol の CPK 色）
  const CPK = {
    H: '#ffffff', He: '#d9ffff', Li: '#cc80ff', Be: '#c2ff00', B: '#ffb5b5', C: '#909090', N: '#3050f8', O: '#ff0d0d',
    F: '#90e050', Na: '#ab5cf2', Mg: '#8aff00', Al: '#bfa6a6', Si: '#f0c8a0', P: '#ff8000', S: '#ffff30', Cl: '#1ff01f',
    K: '#8f40d4', Ca: '#3dff00', Fe: '#e06633', Co: '#f090a0', Ni: '#50d050', Cu: '#c88033', Zn: '#7d80b0', Ge: '#668f8f',
    As: '#bd80e3', Se: '#ffa100', Br: '#a62929', Sn: '#668080', I: '#940094', Pt: '#d0d0e0', Au: '#ffd123', Hg: '#b8b8d0',
  };
  // ファンデルワールス半径（Å, Bondi など）
  const VDW = {
    H: 1.20, He: 1.40, Li: 1.82, Be: 1.53, B: 1.92, C: 1.70, N: 1.55, O: 1.52, F: 1.47, Na: 2.27, Mg: 1.73, Al: 1.84,
    Si: 2.10, P: 1.80, S: 1.80, Cl: 1.75, K: 2.75, Ca: 2.31, Fe: 2.04, Co: 2.00, Ni: 1.63, Cu: 1.40, Zn: 1.39, Ge: 2.11,
    As: 1.85, Se: 1.90, Br: 1.85, Sn: 2.17, I: 1.98, Pt: 1.75, Au: 1.66, Hg: 1.55,
  };
  // 共有結合半径（Å, Cordero 2008）
  const COV = {
    H: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02, Br: 1.20, I: 1.39,
    Li: 1.28, Na: 1.66, Mg: 1.41, Al: 1.21, Ge: 1.20, As: 1.19, Se: 1.20, Sn: 1.39, Fe: 1.32, Co: 1.26, Ni: 1.24,
    Cu: 1.32, Zn: 1.22, Pt: 1.36, Au: 1.36, Hg: 1.32,
  };
  const isElement = s => /^[A-Z][a-z]?$/.test(s) && (s in VDW || s in CPK);
  const vdw = el => VDW[el] || 2.0;
  const cov = el => COV[el] || 0.8;
  // 元素ごとの色は自分好みに変えられる（ブラウザに保存）
  let custom = {};
  try { custom = JSON.parse(localStorage.getItem('m3dColors') || '{}') || {}; } catch (e) { custom = {}; }
  const saveCustom = () => { try { localStorage.setItem('m3dColors', JSON.stringify(custom)); } catch (e) { /* 保存できなくても続ける */ } };
  const defCol = el => CPK[el] || '#ff1493';
  const col = el => custom[el] || defCol(el);

  // よく使う略号を原子に展開する。最初の原子が構造式の原子の位置に来る。
  // [元素, つながる相手の番号, 結合次数]、ring は環を閉じる結合
  const ABBR3D = {
    Me: [['C']], Et: [['C'], ['C', 0]], Pr: [['C'], ['C', 0], ['C', 1]], nPr: [['C'], ['C', 0], ['C', 1]],
    iPr: [['C'], ['C', 0], ['C', 0]], Bu: [['C'], ['C', 0], ['C', 1], ['C', 2]], nBu: [['C'], ['C', 0], ['C', 1], ['C', 2]],
    tBu: [['C'], ['C', 0], ['C', 0], ['C', 0]],
    OMe: [['O'], ['C', 0]], MeO: [['O'], ['C', 0]], OEt: [['O'], ['C', 0], ['C', 1]], EtO: [['O'], ['C', 0], ['C', 1]],
    SMe: [['S'], ['C', 0]], NMe2: [['N'], ['C', 0], ['C', 0]], Me2N: [['N'], ['C', 0], ['C', 0]], NHMe: [['N'], ['C', 0]],
    CF3: [['C'], ['F', 0], ['F', 0], ['F', 0]], F3C: [['C'], ['F', 0], ['F', 0], ['F', 0]],
    CN: [['C'], ['N', 0, 3]], NC: [['C'], ['N', 0, 3]],
    CHO: [['C'], ['O', 0, 2]], OHC: [['C'], ['O', 0, 2]],
    CO2H: [['C'], ['O', 0, 2], ['O', 0]], COOH: [['C'], ['O', 0, 2], ['O', 0]], HO2C: [['C'], ['O', 0, 2], ['O', 0]],
    CO2Me: [['C'], ['O', 0, 2], ['O', 0], ['C', 2]], MeO2C: [['C'], ['O', 0, 2], ['O', 0], ['C', 2]],
    CO2Et: [['C'], ['O', 0, 2], ['O', 0], ['C', 2], ['C', 3]], EtO2C: [['C'], ['O', 0, 2], ['O', 0], ['C', 2], ['C', 3]],
    Ac: [['C'], ['O', 0, 2], ['C', 0]], OAc: [['O'], ['C', 0], ['O', 1, 2], ['C', 1]], AcO: [['O'], ['C', 0], ['O', 1, 2], ['C', 1]],
    NO2: [['N', -1, 1, 1], ['O', 0, 2], ['O', 0, 1, -1]], O2N: [['N', -1, 1, 1], ['O', 0, 2], ['O', 0, 1, -1]],
    Ph: { atoms: [['C'], ['C', 0, 2], ['C', 1], ['C', 2, 2], ['C', 3], ['C', 4, 2]], ring: [[5, 0, 1]] },
    Bn: { atoms: [['C'], ['C', 0], ['C', 1, 2], ['C', 2], ['C', 3, 2], ['C', 4], ['C', 5, 2]], ring: [[6, 1, 1]] },
  };

  // 構造式の原子と結合を、元素だけの原子リストに直す
  function expand(atoms, bonds, L) {
    const A = [], B = [], map = new Map();
    for (const a of atoms) {
      const el = a.el || 'C';
      const ab = ABBR3D[el];
      const base = { x: a.x, y: a.y, z: a.z || 0 };
      if (isElement(el) || !ab) {
        map.set(a.id, A.length);
        A.push({ el: isElement(el) ? el : 'C', charge: a.charge || 0, ...base });
        continue;
      }
      const list = Array.isArray(ab) ? ab : ab.atoms;
      const start = A.length;
      map.set(a.id, start);
      list.forEach(([e, parent, order = 1, charge = 0], i) => {
        const ang = i * 2.1;
        A.push({ el: e, charge, x: base.x + (i ? Math.cos(ang) * L * 0.8 * Math.ceil(i / 3) : 0), y: base.y + (i ? Math.sin(ang) * L * 0.8 * Math.ceil(i / 3) : 0), z: base.z + (i % 2 ? 0.3 : -0.3) * L });
        if (i > 0) B.push([start + parent, start + i, order]);
      });
      for (const [p, q, o] of (ab.ring || [])) B.push([start + p, start + q, o]);
    }
    for (const b of bonds) {
      if (!map.has(b.a) || !map.has(b.b)) continue;
      B.push([map.get(b.a), map.get(b.b), Math.max(1, Math.min(3, Math.round(b.order || 1)))]);
    }
    return { A, B };
  }

  // つながっているまとまり（分子）ごとに分ける
  function components(n, B) {
    const adj = Array.from({ length: n }, () => []);
    for (const [i, j] of B) { adj[i].push(j); adj[j].push(i); }
    const seen = new Array(n).fill(false), comps = [];
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const c = [], st = [s];
      seen[s] = true;
      while (st.length) { const v = st.pop(); c.push(v); for (const w of adj[v]) if (!seen[w]) { seen[w] = true; st.push(w); } }
      comps.push(c.sort((a, b) => a - b));
    }
    return comps;
  }

  function molfile(A, B, idx, s) {
    const pos = new Map(idx.map((v, k) => [v, k]));
    const bonds = B.filter(([i, j]) => pos.has(i) && pos.has(j));
    const pad = (v, w) => String(v).padStart(w);
    const f = v => v.toFixed(4).padStart(10);
    let out = '\n  BoronDraw\n\n' + pad(idx.length, 3) + pad(bonds.length, 3) + '  0  0  0  0  0  0  0  0999 V2000\n';
    for (const i of idx) out += f(A[i].x * s) + f(-A[i].y * s) + f(0) + ' ' + A[i].el.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0\n';
    for (const [i, j, o] of bonds) out += pad(pos.get(i) + 1, 3) + pad(pos.get(j) + 1, 3) + pad(o, 3) + '  0\n';
    const ch = idx.filter(i => A[i].charge);
    for (let k = 0; k < ch.length; k += 8) {
      const part = ch.slice(k, k + 8);
      out += 'M  CHG' + pad(part.length, 3) + part.map(i => pad(pos.get(i) + 1, 4) + pad(A[i].charge, 4)).join('') + '\n';
    }
    return out + 'M  END\n';
  }

  let oclPromise = null;
  function loadOCL() {
    if (!oclPromise) {
      oclPromise = (async () => {
        const OCL = await import('./vendor/openchemlib.js');
        const res = await fetch('vendor/ocl-resources.json');
        OCL.Resources.register(await res.text());
        return OCL;
      })();
      oclPromise.catch(() => { oclPromise = null; });
    }
    return oclPromise;
  }

  // OpenChemLib で 3D 座標を作る（できなければ null）
  function viaOCL(OCL, A, B, idx, s) {
    try {
      const m = OCL.Molecule.fromMolfile(molfile(A, B, idx, s));
      const conf = new OCL.ConformerGenerator(7).getOneConformerAsMolecule(m);
      if (!conf) return null;
      try { new OCL.ForceFieldMMFF94(conf, 'MMFF94s+', {}).minimise({ maxIts: 800 }); } catch (e) { /* 力場が使えない元素はそのまま */ }
      const atoms = [], bonds = [];
      for (let i = 0; i < conf.getAllAtoms(); i++) atoms.push({ el: conf.getAtomLabel(i), x: conf.getAtomX(i), y: conf.getAtomY(i), z: conf.getAtomZ(i) });
      for (let b = 0; b < conf.getAllBonds(); b++) bonds.push([conf.getBondAtom(0, b), conf.getBondAtom(1, b), conf.getBondOrder(b)]);
      if (atoms.some(a => !isFinite(a.x + a.y + a.z))) return null;
      return { atoms, bonds };
    } catch (e) {
      return null;
    }
  }

  // ばねで形を整える（ホウ素クラスターなど）
  function viaSprings(A, B, idx, s) {
    const pos = new Map(idx.map((v, k) => [v, k]));
    const n = idx.length;
    const els = idx.map(i => A[i].el);
    const bonds = B.filter(([i, j]) => pos.has(i) && pos.has(j)).map(([i, j, o]) => [pos.get(i), pos.get(j), o]);
    const nb = Array.from({ length: n }, () => new Set());
    for (const [i, j] of bonds) { nb[i].add(j); nb[j].add(i); }
    const cons = [];   // [i, j, 目標距離, 強さ]
    const ico = findIcosahedron(nb);   // 正二十面体のかご（B12 など）があれば理想の形を使う
    const EDGE = 1.78;                 // B12 かごの B–B 距離（Å）
    const inCage = new Set(ico ? ico.order : []);
    const bl = (i, j) => (inCage.has(i) && inCage.has(j) ? EDGE : cov(els[i]) + cov(els[j]));
    for (const [i, j] of bonds) cons.push([i, j, bl(i, j), 1]);
    for (let c = 0; c < n; c++) {
      const list = [...nb[c]];
      for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) {
        const i = list[p], j = list[q];
        if (nb[i].has(j)) continue;
        const term = nb[i].size === 1 || nb[j].size === 1;
        const ang = (list.length >= 5 && term ? 121.7 : list.length >= 5 ? 108 : list.length === 3 && !term ? 120 : 109.5) * Math.PI / 180;
        const a = bl(c, i), b = bl(c, j);
        cons.push([i, j, Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(ang)), 0.4]);
      }
    }
    const pairsKnown = new Set(cons.map(([i, j]) => Math.min(i, j) * n + Math.max(i, j)));
    let best = null;
    for (let trial = 0; trial < 6; trial++) {
      const P = idx.map(i => [A[i].x * s, A[i].y * s, A[i].z * s + (Math.random() - 0.5) * 1.2]);
      if (ico) placeIcosahedron(P, ico, nb, EDGE, bl);
      for (let it = 0; it < 700; it++) {
        const k = it < 500 ? 1 : 0.5;
        for (const [i, j, d0, w] of cons) relax(P, i, j, d0, w * 0.5 * k, false);
        if (it % 3 === 0) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!pairsKnown.has(i * n + j)) relax(P, i, j, 2.6, 0.1, true);
      }
      let stress = 0;
      for (const [i, j, d0, w] of cons) { const d = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1], P[i][2] - P[j][2]); stress += w * (d - d0) ** 2; }
      if (!best || stress < best.stress) best = { stress, P };
    }
    return { atoms: best.P.map((p, k) => ({ el: els[k], x: p[0], y: -p[1], z: p[2] })), bonds, ideal: !!ico };
  }
  // 12 個の原子がそれぞれ互いに 5 本ずつ結合している「かご」を探す
  function findIcosahedron(nb) {
    const n = nb.length;
    const cand = [];
    for (let i = 0; i < n; i++) if (nb[i].size >= 5) cand.push(i);
    if (cand.length < 12) return null;
    const cs = new Set(cand);
    const deg = i => [...nb[i]].filter(j => cs.has(j)).length;
    let set = cand.filter(i => deg(i) === 5);
    if (set.length !== 12) return null;
    const S = new Set(set);
    const N = i => [...nb[i]].filter(j => S.has(j));
    if (set.some(i => N(i).length !== 5)) return null;
    // 上の頂点、その周りの 5 個（輪の順）、下の 5 個、下の頂点
    const top = set[0];
    const ring = N(top);
    const ordered = [ring[0]];
    while (ordered.length < 5) {
      const last = ordered[ordered.length - 1];
      const next = ring.find(r => !ordered.includes(r) && nb[last].has(r));
      if (next === undefined) return null;
      ordered.push(next);
    }
    const lower = [];
    for (let k = 0; k < 5; k++) {
      const a = ordered[k], b = ordered[(k + 1) % 5];
      const c = set.find(v => v !== top && !ordered.includes(v) && nb[a].has(v) && nb[b].has(v));
      if (c === undefined) return null;
      lower.push(c);
    }
    const bottom = set.find(v => v !== top && !ordered.includes(v) && !lower.includes(v));
    if (bottom === undefined) return null;
    return { order: [top, ...ordered, ...lower, bottom], top, ring: ordered, lower, bottom };
  }
  // かごを理想の正二十面体に置き、外向きの原子をかごの中心から放射状に置く
  function placeIcosahedron(P, ico, nb, edge, bl) {
    const c = [0, 1, 2].map(k => ico.order.reduce((t, i) => t + P[i][k], 0) / 12);
    const R = 0.8507 * edge, zt = 0.9511 * edge, zr = 0.4253 * edge;
    const put = (i, v) => { P[i] = [c[0] + v[0], c[1] + v[1], c[2] + v[2]]; };
    put(ico.top, [0, 0, zt]);
    ico.ring.forEach((i, k) => { const a = 2 * Math.PI * k / 5; put(i, [R * Math.cos(a), R * Math.sin(a), zr]); });
    ico.lower.forEach((i, k) => { const a = 2 * Math.PI * (k + 0.5) / 5; put(i, [R * Math.cos(a), R * Math.sin(a), -zr]); });
    put(ico.bottom, [0, 0, -zt]);
    const cage = new Set(ico.order);
    for (const i of ico.order) {
      const dir = [P[i][0] - c[0], P[i][1] - c[1], P[i][2] - c[2]];
      const l = Math.hypot(...dir);
      for (const j of nb[i]) {
        if (cage.has(j)) continue;
        const d = bl(i, j);
        P[j] = [P[i][0] + dir[0] / l * d, P[i][1] + dir[1] / l * d, P[i][2] + dir[2] / l * d];
      }
    }
  }
  function relax(P, i, j, d0, w, onlyPush) {
    const dx = P[j][0] - P[i][0], dy = P[j][1] - P[i][1], dz = P[j][2] - P[i][2];
    const d = Math.hypot(dx, dy, dz) || 1e-3;
    if (onlyPush && d >= d0) return;
    const f = w * (d - d0) / d;
    P[i][0] += dx * f; P[i][1] += dy * f; P[i][2] += dz * f;
    P[j][0] -= dx * f; P[j][1] -= dy * f; P[j][2] -= dz * f;
  }

  // 主成分で向きをそろえる（いちばん広がった方向を横、次を縦にして、構造式と同じように平らに見せる）
  function orient(atoms) {
    const n = atoms.length;
    const c = [0, 1, 2].map(k => atoms.reduce((t, a) => t + [a.x, a.y, a.z][k], 0) / n);
    const P = atoms.map(a => [a.x - c[0], a.y - c[1], a.z - c[2]]);
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const p of P) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += p[i] * p[j];
    const vecs = [];
    let M = C.map(r => r.slice());
    for (let k = 0; k < 2; k++) {
      let v = [1, 0.7, 0.3];
      for (let it = 0; it < 100; it++) {
        const w = [0, 1, 2].map(i => M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]);
        const l = Math.hypot(...w) || 1;
        v = w.map(x => x / l);
      }
      const lam = [0, 1, 2].reduce((t, i) => t + v[i] * (M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]), 0);
      vecs.push(v);
      M = M.map((r, i) => r.map((x, j) => x - lam * v[i] * v[j]));
    }
    const [e1, e2] = vecs;
    const e3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return P.map(p => [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2], p[0] * e3[0] + p[1] * e3[1] + p[2] * e3[2]]);
  }

  async function build(atoms, bonds, L) {
    const s = 1.5 / L;   // 構造式の 1 結合 ≒ 1.5 Å
    const { A, B } = expand(atoms, bonds, L);
    if (!A.length) return null;
    const comps = components(A.length, B);
    let OCL = null;
    try { OCL = await loadOCL(); } catch (e) { OCL = null; }
    const out = { atoms: [], bonds: [], approx: false, orders: true };
    for (const idx of comps) {
      let r = OCL ? viaOCL(OCL, A, B, idx, s) : null;
      if (!r) { r = viaSprings(A, B, idx, s); if (idx.length > 1 && !r.ideal) out.approx = true; }
      // 構造式での位置関係を保つよう、まとまりの中心を構造式の中心に合わせる
      const cx = idx.reduce((t, i) => t + A[i].x, 0) / idx.length * s, cy = -idx.reduce((t, i) => t + A[i].y, 0) / idx.length * s;
      const n = r.atoms.length;
      const mx = r.atoms.reduce((t, a) => t + a.x, 0) / n, my = r.atoms.reduce((t, a) => t + a.y, 0) / n, mz = r.atoms.reduce((t, a) => t + a.z, 0) / n;
      const off = out.atoms.length;
      for (const a of r.atoms) out.atoms.push({ el: a.el, x: a.x - mx + cx, y: a.y - my + cy, z: a.z - mz });
      for (const [i, j, o] of r.bonds) out.bonds.push([i + off, j + off, o]);
    }
    const P = orient(out.atoms);
    out.atoms.forEach((a, i) => { a.x = P[i][0]; a.y = P[i][1]; a.z = P[i][2]; });
    return out;
  }

  // ---------------------------------------------------------
  // 表示画面
  // ---------------------------------------------------------
  const NS = 'http://www.w3.org/2000/svg';
  let ui = null, model = null, R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], mode = 'ball', showH = true, zoom = 1, baseScale = 30;

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const shade = (hex, k) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const f = k < 0 ? c.map(v => v * (1 + k)) : c.map(v => v + (255 - v) * k);
    return '#' + f.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  };

  function makeUI() {
    const wrap = document.createElement('div');
    wrap.className = 'm3d-overlay';
    wrap.innerHTML = `
      <div class="m3d-panel" role="dialog" aria-label="立体モデル">
        <div class="m3d-head">
          <b>立体モデル</b><span id="m3d-title" class="m3d-title"></span>
          <span class="m3d-modes">
            <button data-m3d="ball" class="active">ボール＆スティック</button>
            <button data-m3d="sphere">スフィア（空間充填）</button>
          </span>
          <label class="m3d-h"><input type="checkbox" id="m3d-h" checked> 水素を表示</label>
          <span class="m3d-spacer"></span>
          <button id="m3d-png" title="背景透明の PNG（高解像度）">PNG</button>
          <button id="m3d-svg" title="Illustrator で編集できる SVG">SVG</button>
          <button id="m3d-pdb" title="原子の立体座標（Å）を PDB ファイルで保存（PyMOL・Chimera・VESTA などで開けます）">PDB</button>
          <button id="m3d-close" title="閉じる (Esc)">✕</button>
        </div>
        <div class="m3d-colors"><span class="m3d-colors-label">色:</span><span id="m3d-chips"></span><button id="m3d-reset" title="すべての元素を標準の色（CPK 色）に戻す">標準の色に戻す</button><span class="m3d-spacer"></span><span class="m3d-colors-label">構造式に変換:</span><button id="m3d-to2d-view" title="いま見ている向きのまま、構造式として描画エリアに置く（3D 回転も使えます）">この向きで</button><button id="m3d-to2d-flat" title="ふつうの構造式のように平面にきれいに並べ直して置く">平面に整理</button></div>
        <div class="m3d-stage"><svg id="m3d-svg-el" xmlns="${NS}"></svg><div class="m3d-msg" hidden></div></div>
        <div class="m3d-foot"><span id="m3d-size"></span><span class="m3d-tip">ドラッグで回転・ホイール（2本指）で拡大縮小。原子の大きさはファンデルワールス半径、色は CPK 色です。</span></div>
      </div>`;
    document.body.appendChild(wrap);
    const svg = wrap.querySelector('#m3d-svg-el');
    wrap.addEventListener('pointerdown', e => { if (e.target === wrap) close(); });
    wrap.querySelector('#m3d-close').addEventListener('click', close);
    for (const b of wrap.querySelectorAll('[data-m3d]')) b.addEventListener('click', () => {
      mode = b.dataset.m3d;
      for (const x of wrap.querySelectorAll('[data-m3d]')) x.classList.toggle('active', x === b);
      draw();
    });
    wrap.querySelector('#m3d-h').addEventListener('change', e => { showH = e.target.checked; draw(); });
    wrap.querySelector('#m3d-png').addEventListener('click', savePng);
    wrap.querySelector('#m3d-reset').addEventListener('click', () => { custom = {}; saveCustom(); buildChips(); draw(); });
    wrap.querySelector('#m3d-svg').addEventListener('click', saveSvg);
    wrap.querySelector('#m3d-pdb').addEventListener('click', savePdb);
    for (const [id, flat] of [['#m3d-to2d-view', false], ['#m3d-to2d-flat', true]]) wrap.querySelector(id).addEventListener('click', async () => {
      if (!model || !api.onToStructure) return;
      // 見ている向きに回した座標（y は上向き）
      const atoms = model.atoms.map(a => {
        const p = [0, 1, 2].map(k => R[k][0] * a.x + R[k][1] * a.y + R[k][2] * a.z);
        return { el: a.el, x: p[0], y: p[1], z: p[2], charge: a.charge || 0 };
      });
      const ok = await api.onToStructure({ atoms, bonds: model.bonds, flat, orders: !!model.orders, raw: model.atoms });
      if (ok !== false) close();
    });
    let last = null;
    svg.addEventListener('pointerdown', e => { dragging = true; last = { x: e.clientX, y: e.clientY }; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', e => {
      if (!last) return;
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      R = mul(rot(1, dx * 0.01), mul(rot(0, -dy * 0.01), R));
      draw();
    });
    svg.addEventListener('pointerup', () => { last = null; dragging = false; draw(); });
    svg.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.2, Math.min(6, zoom * Math.exp(-e.deltaY * 0.002))); draw(); }, { passive: false });
    document.addEventListener('keydown', e => { if (ui && !ui.wrap.hidden && e.key === 'Escape') close(); });
    return { wrap, svg, msg: wrap.querySelector('.m3d-msg'), size: wrap.querySelector('#m3d-size') };
  }
  // 分子に含まれる元素ごとの色ボタン。押すと色を選べる
  function buildChips() {
    const box = ui.wrap.querySelector('#m3d-chips');
    box.replaceChildren();
    if (!model) return;
    const els = [...new Set(model.atoms.map(a => a.el))].sort((a, b) => (a === 'C' ? -1 : b === 'C' ? 1 : a === 'H' ? -1 : b === 'H' ? 1 : a.localeCompare(b)));
    for (const e of els) {
      const lab = document.createElement('button');
      lab.type = 'button';
      lab.className = 'm3d-chip' + (custom[e] ? ' custom' : '');
      lab.title = `${e} の色を変える` + (custom[e] ? '（変更済み）' : '（いまは標準の色）');
      const dot = document.createElement('span');
      dot.className = 'm3d-dot';
      dot.style.background = col(e);
      const name = document.createElement('span');
      name.textContent = e;
      lab.addEventListener('click', () => ColorPalette.open(lab, col(e), (c, preview) => {
        custom[e] = c;
        dot.style.background = c;
        lab.classList.add('custom');
        draw();
        if (!preview) saveCustom();
      }));
      lab.append(dot, name);
      box.appendChild(lab);
    }
  }
  function rot(axis, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return axis === 0 ? [[1, 0, 0], [0, c, -s], [0, s, c]] : [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  }
  function mul(X, Y) { return X.map((r, i) => [0, 1, 2].map(j => r[0] * Y[0][j] + r[1] * Y[1][j] + r[2] * Y[2][j])); }

  let dragging = false, lastDraw = 0, hiTimer = 0;
  function close() { if (ui) ui.wrap.hidden = true; }

  // ---- 一点ずつ光を計算して描く（球と円柱を z バッファで重ね、柔らかい陰・つや・接するところの暗がり・床の影） ----
  const toLin = v => Math.pow(v / 255, 2.2);
  const LIGHT = (() => { const v = [-0.42, -0.62, 0.66], n = Math.hypot(...v); return v.map(x => x / n); })();
  const HALF = (() => { const v = [LIGHT[0], LIGHT[1], LIGHT[2] + 1], n = Math.hypot(...v); return v.map(x => x / n); })();
  function renderRaster(vis, P, X, Y, sc, f) {
    const ballR = el2 => (mode === 'sphere' ? vdw(el2) : vdw(el2) * 0.26) * sc * f;
    const atoms = vis.map(a => { const p = P.get(a.i); return { x: X(p) * f, y: Y(p) * f, z: p[2] * sc * f, r: ballR(a.el), c: col(a.el), i: a.i }; });
    if (!atoms.length) return null;
    const byI = new Map(atoms.map(a => [a.i, a]));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const a of atoms) { x0 = Math.min(x0, a.x - a.r); y0 = Math.min(y0, a.y - a.r); x1 = Math.max(x1, a.x + a.r); y1 = Math.max(y1, a.y + a.r); }
    const mw = x1 - x0, mh = y1 - y0;
    // 床の影の分だけ下に広げる
    const shY = y1 + Math.max(mh * 0.16, 12 * f), shRx = mw * 0.42, shRy = Math.max(mw * 0.06, 4 * f);
    const pad = 4 * f;
    const ox = Math.floor(x0 - pad), oy = Math.floor(y0 - pad);
    const w = Math.ceil(x1 + pad) - ox, h = Math.ceil(Math.max(y1, shY + shRy * 2.5) + pad) - oy;
    if (w <= 0 || h <= 0 || w * h > 40e6) return null;
    const N = w * h;
    const depth = new Float32Array(N).fill(-Infinity);
    const nrm = new Float32Array(N * 3), rgb = new Float32Array(N * 3), id = new Int32Array(N).fill(-1);
    const colCache = new Map();
    const lin = hex => { let v = colCache.get(hex); if (!v) { v = [1, 3, 5].map(k => toLin(parseInt(hex.slice(k, k + 2), 16))); colCache.set(hex, v); } return v; };
    let oid = 0;
    // 球
    for (const a of atoms) {
      const c = lin(a.c), r = a.r, r2 = r * r, me = oid++;
      const xa = Math.max(0, Math.floor(a.x - r - ox)), xb = Math.min(w - 1, Math.ceil(a.x + r - ox));
      const ya = Math.max(0, Math.floor(a.y - r - oy)), yb = Math.min(h - 1, Math.ceil(a.y + r - oy));
      for (let py = ya; py <= yb; py++) {
        const dy = py + oy + 0.5 - a.y;
        for (let px = xa; px <= xb; px++) {
          const dx = px + ox + 0.5 - a.x, d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;
          const nz = Math.sqrt(r2 - d2), z = a.z + nz, k = py * w + px;
          if (z <= depth[k]) continue;
          depth[k] = z; id[k] = me;
          nrm[k * 3] = dx / r; nrm[k * 3 + 1] = dy / r; nrm[k * 3 + 2] = nz / r;
          rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2];
        }
      }
    }
    // 円柱（ボール＆スティックのとき）
    if (mode === 'ball') {
      const s = 0.14 * sc * f, s2 = s * s;
      for (const [i, j] of model.bonds) {
        const A = byI.get(i), B = byI.get(j);
        if (!A || !B) continue;
        const D = [B.x - A.x, B.y - A.y, B.z - A.z], L = Math.hypot(...D);
        if (L < 1e-6) continue;
        const d = D.map(v => v / L), qa = 1 - d[2] * d[2];
        if (qa < 1e-4) continue;
        const pe = [-d[2] * d[0], -d[2] * d[1], 1 - d[2] * d[2]];
        const cA = lin(A.c), cB = lin(B.c), me = oid++;
        const xa = Math.max(0, Math.floor(Math.min(A.x, B.x) - s - ox)), xb = Math.min(w - 1, Math.ceil(Math.max(A.x, B.x) + s - ox));
        const ya = Math.max(0, Math.floor(Math.min(A.y, B.y) - s - oy)), yb = Math.min(h - 1, Math.ceil(Math.max(A.y, B.y) + s - oy));
        for (let py = ya; py <= yb; py++) {
          const wy = py + oy + 0.5 - A.y;
          for (let px = xa; px <= xb; px++) {
            const wx = px + ox + 0.5 - A.x, wz = -A.z;
            const dot0 = wx * d[0] + wy * d[1] + wz * d[2];
            const p0 = [wx - dot0 * d[0], wy - dot0 * d[1], wz - dot0 * d[2]];
            const qb = 2 * (p0[0] * pe[0] + p0[1] * pe[1] + p0[2] * pe[2]);
            const qc = p0[0] * p0[0] + p0[1] * p0[1] + p0[2] * p0[2] - s2;
            const disc = qb * qb - 4 * qa * qc;
            if (disc < 0) continue;
            const t = (-qb + Math.sqrt(disc)) / (2 * qa);
            const u = dot0 + t * d[2];
            if (u < 0 || u > L) continue;
            const k = py * w + px, z = t;
            if (z <= depth[k]) continue;
            depth[k] = z; id[k] = me;
            nrm[k * 3] = (p0[0] + t * pe[0]) / s; nrm[k * 3 + 1] = (p0[1] + t * pe[1]) / s; nrm[k * 3 + 2] = (p0[2] + t * pe[2]) / s;
            const c = u < L / 2 ? cA : cB;
            rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2];
          }
        }
      }
    }
    // 接するところの暗がり（画面の奥行きから近似）
    let zLo = Infinity, zHi = -Infinity;
    for (const a of atoms) { zLo = Math.min(zLo, a.z - a.r); zHi = Math.max(zHi, a.z + a.r); }
    const R = (mode === 'sphere' ? 1.2 : 0.7) * sc * f;
    // 暗がりは粗い格子（約 1 画面ピクセルごと）で計算してからなめらかにつなぐ（速さのため）
    const NS_ = 12, g = Math.max(1, Math.round(f));
    const ROTS = [0, 1, 2, 3].map(r => { const o = []; for (let q = 0; q < NS_; q++) { const ang = q * 2.399963 + r * 1.3, rr = R * Math.sqrt((q + 0.5) / NS_); o.push([Math.round(Math.cos(ang) * rr), Math.round(Math.sin(ang) * rr)]); } return o; });
    const gw = Math.ceil(w / g), gh = Math.ceil(h / g);
    const aoG = new Float32Array(gw * gh), idG = new Int32Array(gw * gh).fill(-1);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const px = Math.min(w - 1, gx * g), py = Math.min(h - 1, gy * g), k = py * w + px;
      if (id[k] < 0) continue;
      idG[gy * gw + gx] = id[k];
      const z = depth[k], S = ROTS[(gx * 7 + gy * 13) & 3];
      let occ = 0;
      for (const [sx, sy] of S) {
        const qx = px + sx, qy = py + sy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const dz = depth[qy * w + qx] - z;
        if (dz > 0 && dz < R * 3) {
          const hz = dz / (Math.hypot(sx, sy) || 1) - 0.08;
          if (hz > 0) occ += Math.min(1, hz) * (dz > 2 * R ? (3 - dz / R) : 1);
        }
      }
      aoG[gy * gw + gx] = Math.min(1, occ / NS_ * 1.5);
    }
    const aoS = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const q0 = gy * gw + gx, me = idG[q0];
      if (me < 0) continue;
      let sum = 0, cnt = 0;
      for (let yy = -2; yy <= 2; yy++) { const qy = gy + yy; if (qy < 0 || qy >= gh) continue;
        for (let xx = -2; xx <= 2; xx++) { const qx = gx + xx; if (qx < 0 || qx >= gw) continue; const q = qy * gw + qx; if (idG[q] === me) { sum += aoG[q]; cnt++; } } }
      aoS[q0] = sum / cnt;
    }
    const aoAt = (px, py) => aoS[Math.min(gh - 1, Math.round(py / g)) * gw + Math.min(gw - 1, Math.round(px / g))];
    const out = new Uint8ClampedArray(N * 4);
    const enc = v => 255 * Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const k = py * w + px;
      if (id[k] < 0) continue;
      const z = depth[k];
      const ao = 1 - 0.8 * aoAt(px, py);
      const nx = nrm[k * 3], ny = nrm[k * 3 + 1], nz = nrm[k * 3 + 2];
      const ndl = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2];
      const diff = Math.max(0, (ndl + 0.25) / 1.25);
      const ndh = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
      const spec = 0.6 * Math.pow(ndh, 60) + 0.12 * Math.pow(ndh, 8);
      const fres = Math.pow(1 - Math.max(0, nz), 3) * 0.12;   // 縁にうっすら空の照り返し
      const fog = zHi - zLo > 1 ? 0.18 * (zHi - z) / (zHi - zLo) : 0;
      const lightK = (0.22 * ao + 0.85 * diff * (0.55 + 0.45 * ao)) * (1 - fog);
      for (let ch = 0; ch < 3; ch++) out[k * 4 + ch] = enc(rgb[k * 3 + ch] * lightK + (spec + fres) * (0.6 + 0.4 * ao));
      out[k * 4 + 3] = 255;
    }
    // 縁のギザギザをならす
    const aa = new Uint8ClampedArray(out);
    for (let py = 1; py < h - 1; py++) for (let px = 1; px < w - 1; px++) {
      const k = py * w + px, me = id[k];
      if (me === id[k - 1] && me === id[k + 1] && me === id[k - w] && me === id[k + w]) continue;
      const acc = [0, 0, 0, 0];
      for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) {
        const q = (k + yy * w + xx) * 4, al = out[q + 3];
        acc[0] += out[q] * al; acc[1] += out[q + 1] * al; acc[2] += out[q + 2] * al; acc[3] += al;
      }
      if (acc[3] > 0) { aa[k * 4] = acc[0] / acc[3]; aa[k * 4 + 1] = acc[1] / acc[3]; aa[k * 4 + 2] = acc[2] / acc[3]; }
      aa[k * 4 + 3] = acc[3] / 9;
    }
    const mc = document.createElement('canvas'); mc.width = w; mc.height = h;
    mc.getContext('2d').putImageData(new ImageData(aa, w, h), 0, 0);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    // 床の影
    ctx.save();
    ctx.translate((x0 + x1) / 2 - ox, shY - oy); ctx.scale(1, shRy / shRx);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, shRx * 1.15);
    sg.addColorStop(0, 'rgba(40,44,56,0.42)'); sg.addColorStop(0.55, 'rgba(40,44,56,0.2)'); sg.addColorStop(1, 'rgba(40,44,56,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(0, 0, shRx * 1.15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.drawImage(mc, 0, 0);
    return { x: ox, y: oy, w, h, url: c.toDataURL('image/png') };
  }

  // 描く。svg を返す（保存にも使う）
  function draw(target) {
    const svg = target || ui.svg;
    svg.replaceChildren();
    if (!model) return svg;
    const W = target ? +svg.getAttribute('width') : ui.svg.clientWidth || 800;
    const H = target ? +svg.getAttribute('height') : ui.svg.clientHeight || 520;
    if (!target) svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const vis = model.atoms.map((a, i) => ({ ...a, i })).filter(a => showH || a.el !== 'H');
    const visSet = new Set(vis.map(a => a.i));
    const P = new Map();
    for (const a of vis) {
      const p = [0, 1, 2].map(k => R[k][0] * a.x + R[k][1] * a.y + R[k][2] * a.z);
      P.set(a.i, p);
    }
    // 大きさ: 原子の表面まで含めた広がり（Å）
    const ext = [0, 1, 2].map(k => {
      let lo = Infinity, hi = -Infinity;
      for (const a of vis) { const p = P.get(a.i), r = vdw(a.el); lo = Math.min(lo, p[k] - r); hi = Math.max(hi, p[k] + r); }
      return [lo, hi];
    });
    const sc = baseScale * zoom;
    const cx = W / 2 - (ext[0][0] + ext[0][1]) / 2 * sc, cy = H / 2 + (ext[1][0] + ext[1][1]) / 2 * sc;
    const X = p => cx + p[0] * sc, Y = p => cy - p[1] * sc;
    // 光の計算で一点ずつ塗る（レイトレース風）。表示は 2 倍、保存は 3 倍の細かさ。回している間は 1 倍で軽く
    const now = performance.now();
    const quick = !target && (dragging || now - lastDraw < 250);
    if (!target) lastDraw = now;
    if (quick) { clearTimeout(hiTimer); hiTimer = setTimeout(() => { lastDraw = 0; draw(); }, 260); }
    const f = target ? 3 : (quick ? 1 : 2);
    const img = renderRaster(vis, P, X, Y, sc, f);
    if (img) el('image', { x: img.x / f, y: img.y / f, width: img.w / f, height: img.h / f, href: img.url, preserveAspectRatio: 'none' }, svg);
    // 目盛り（実際の大きさ）
    const nice = [0.5, 1, 2, 5, 10, 20, 50];
    const len = nice.find(v => v * sc >= W * 0.12) || 50;
    const bx = 24, by = H - 22;
    el('line', { x1: bx, y1: by, x2: bx + len * sc, y2: by, stroke: '#333', 'stroke-width': 2 }, svg);
    for (const x of [bx, bx + len * sc]) el('line', { x1: x, y1: by - 5, x2: x, y2: by + 5, stroke: '#333', 'stroke-width': 2 }, svg);
    const t = el('text', { x: bx + len * sc / 2, y: by - 9, 'text-anchor': 'middle', 'font-size': 13, 'font-family': 'Arial, Helvetica, sans-serif', fill: '#333' }, svg);
    t.textContent = `${len} Å`;
    if (!target) {
      const d = ext.map(([lo, hi]) => (hi - lo).toFixed(1));
      ui.size.textContent = `大きさ（原子の表面まで）: 約 ${d[0]} × ${d[1]} × ${d[2]} Å（横 × 縦 × 奥行き）` + (model.approx ? '　※一部は簡易的な形です（力場で扱えない結合）' : '');
    }
    return svg;
  }

  function exportSvgString(w, h) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('xmlns', NS);
    s.setAttribute('width', w); s.setAttribute('height', h);
    s.setAttribute('viewBox', `0 0 ${w} ${h}`);
    draw(s);
    return new XMLSerializer().serializeToString(s);
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function saveSvg() {
    const w = ui.svg.clientWidth, h = ui.svg.clientHeight;
    download(new Blob([exportSvgString(w, h)], { type: 'image/svg+xml' }), `model-${mode}.svg`);
  }
  function savePng() {
    const w = ui.svg.clientWidth, h = ui.svg.clientHeight, k = 4;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w * k; c.height = h * k;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => download(b, `model-${mode}.png`), 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(exportSvgString(w, h));
  }

  // 立体座標（Å）を PDB 形式で保存する（HETATM + CONECT。二重結合は CONECT を 2 回書く慣例）
  function pdbText() {
    const f = (v, w, d) => v.toFixed(d).padStart(w);
    const cnt = {}, lines = ['COMPND    ' + (ui.wrap.querySelector('#m3d-title').textContent || 'BoronDraw model').slice(0, 70), 'AUTHOR    GENERATED BY BORONDRAW'];
    model.atoms.forEach((a, i) => {
      const el = (a.el || 'C').replace(/[^A-Za-z]/g, '').slice(0, 2) || 'C';
      cnt[el] = (cnt[el] || 0) + 1;
      let name = el + cnt[el];
      name = el.length === 1 ? (' ' + name).padEnd(4).slice(0, 4) : name.padEnd(4).slice(0, 4);
      lines.push('HETATM' + String(i + 1).padStart(5) + ' ' + name + ' ' + 'MOL' + ' A' + '   1' + '    ' +
        f(a.x, 8, 3) + f(a.y, 8, 3) + f(a.z || 0, 8, 3) + '  1.00' + '  0.00' + ' '.repeat(10) + el.toUpperCase().padStart(2));
    });
    const nb = model.atoms.map(() => []);
    for (const [i, j, o] of model.bonds || []) {
      const k = Math.max(1, Math.min(3, Math.round(o || 1)));
      for (let r = 0; r < (model.orders ? k : 1); r++) { nb[i].push(j + 1); nb[j].push(i + 1); }
    }
    nb.forEach((list, i) => { for (let s = 0; s < list.length; s += 4) lines.push('CONECT' + String(i + 1).padStart(5) + list.slice(s, s + 4).map(v => String(v).padStart(5)).join('')); });
    lines.push('END');
    return lines.join('\n') + '\n';
  }
  function savePdb() {
    if (!model) return;
    const base = (ui.wrap.querySelector('#m3d-title').textContent || '').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_') || 'model';
    download(new Blob([pdbText()], { type: 'chemical/x-pdb' }), base + '.pdb');
  }

  // ファイルから読んだ 3D 座標（Å）をそのまま表示する
  function show(data, title) {
    if (!ui) ui = makeUI();
    ui.wrap.hidden = false;
    ui.msg.hidden = true;
    const atoms = data.atoms.map(a => ({ ...a }));
    const P = orient(atoms);
    atoms.forEach((a, i) => { a.x = P[i][0]; a.y = P[i][1]; a.z = P[i][2]; });
    model = { atoms, bonds: data.bonds, orders: !!data.orders };
    ui.wrap.querySelector('#m3d-title').textContent = title || '';
    present();
    if (data.capped) { ui.msg.hidden = false; ui.msg.textContent = '原子が多いので、最初の 3000 個だけ表示しています'; }
  }

  async function open(atoms, bonds, bondLength) {
    if (!ui) ui = makeUI();
    ui.wrap.hidden = false;
    ui.wrap.querySelector('#m3d-title').textContent = '';
    ui.svg.replaceChildren();
    ui.msg.hidden = false;
    ui.msg.textContent = '立体の形を計算しています…（初回は部品の読み込みに少し時間がかかります）';
    ui.size.textContent = '';
    try {
      model = await build(atoms, bonds, bondLength);
    } catch (e) {
      model = null;
      ui.msg.textContent = '立体の形を作れませんでした: ' + (e && e.message || e);
      return;
    }
    if (!model) { ui.msg.textContent = '原子がありません。構造式を描いてから押してください。'; return; }
    ui.msg.hidden = true;
    present();
  }
  function present() {
    buildChips();
    R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    zoom = 1;
    // 画面にスフィアモデルが収まる倍率を基準にする（モードを切り替えても同じ縮尺）
    const W = ui.svg.clientWidth || 800, H = ui.svg.clientHeight || 520;
    const ext = [0, 1].map(k => {
      let lo = Infinity, hi = -Infinity;
      for (const a of model.atoms) { const v = k ? a.y : a.x, r = vdw(a.el); lo = Math.min(lo, v - r); hi = Math.max(hi, v + r); }
      return hi - lo;
    });
    baseScale = Math.min((W - 60) / ext[0], (H - 70) / ext[1]);
    draw();
  }

  const api = { open, show, build, loadOCL, onToStructure: null, _state: () => ({ model, mode, R }) };
  return api;
})();

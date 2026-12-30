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
    svg.addEventListener('pointerdown', e => { last = { x: e.clientX, y: e.clientY }; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', e => {
      if (!last) return;
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      R = mul(rot(1, dx * 0.01), mul(rot(0, -dy * 0.01), R));
      draw();
    });
    svg.addEventListener('pointerup', () => { last = null; });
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

  function close() { if (ui) ui.wrap.hidden = true; }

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
    const defs = el('defs', {}, svg);
    const grad = new Set();
    // 球: 焦点を左上にずらした放射グラデーション（明るい面 → 本来の色 → 縁で暗く）
    const g = elName => {
      const id = 'm3d-' + elName + '-' + col(elName).slice(1);
      if (!grad.has(id)) {
        grad.add(id);
        const c = col(elName);
        const rg = el('radialGradient', { id, cx: '0.5', cy: '0.5', r: '0.5', fx: '0.34', fy: '0.3' }, defs);
        el('stop', { offset: '0', 'stop-color': shade(c, 0.7) }, rg);
        el('stop', { offset: '0.2', 'stop-color': shade(c, 0.3) }, rg);
        el('stop', { offset: '0.52', 'stop-color': c }, rg);
        el('stop', { offset: '0.84', 'stop-color': shade(c, -0.38) }, rg);
        el('stop', { offset: '1', 'stop-color': shade(c, -0.6) }, rg);
      }
      return `url(#${id})`;
    };
    // つや（白い光）と、下からの照り返し
    const spec = el('radialGradient', { id: 'm3d-spec', cx: '0.5', cy: '0.5', r: '0.5' }, defs);
    el('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '0.95' }, spec);
    el('stop', { offset: '0.35', 'stop-color': '#fff', 'stop-opacity': '0.55' }, spec);
    el('stop', { offset: '1', 'stop-color': '#fff', 'stop-opacity': '0' }, spec);
    const bounce = el('radialGradient', { id: 'm3d-bounce', cx: '0.5', cy: '0.5', r: '0.5', fx: '0.62', fy: '0.78' }, defs);
    el('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '0' }, bounce);
    el('stop', { offset: '0.72', 'stop-color': '#fff', 'stop-opacity': '0' }, bounce);
    el('stop', { offset: '0.9', 'stop-color': '#fff', 'stop-opacity': '0.16' }, bounce);
    el('stop', { offset: '1', 'stop-color': '#fff', 'stop-opacity': '0' }, bounce);
    // 全体の柔らかい影
    const flt = el('filter', { id: 'm3d-shadow', x: '-20%', y: '-20%', width: '140%', height: '140%' }, defs);
    el('feDropShadow', { dx: (sc * 0.12).toFixed(2), dy: (sc * 0.18).toFixed(2), stdDeviation: (sc * 0.16).toFixed(2), 'flood-color': '#1a2030', 'flood-opacity': '0.28' }, flt);
    const root = el('g', { filter: 'url(#m3d-shadow)' }, svg);
    const items = [];
    const ballR = el2 => (mode === 'sphere' ? vdw(el2) : vdw(el2) * 0.26) * sc;
    for (const a of vis) items.push({ z: P.get(a.i)[2], kind: 'atom', a });
    if (mode === 'ball') {
      for (const [i, j] of model.bonds) if (visSet.has(i) && visSet.has(j)) items.push({ z: (P.get(i)[2] + P.get(j)[2]) / 2 - 0.01, kind: 'bond', i, j });
    }
    items.sort((p, q) => p.z - q.z);
    let zLo = Infinity, zHi = -Infinity;
    for (const a of vis) { const z = P.get(a.i)[2]; zLo = Math.min(zLo, z); zHi = Math.max(zHi, z); }
    const fog = z => zHi - zLo > 0.5 ? 0.2 * (zHi - z) / (zHi - zLo) : 0;   // 奥のものほど少し暗く
    const stick = 0.13 * sc;
    let gid = 0;
    for (const it of items) {
      if (it.kind === 'atom') {
        const p = P.get(it.a.i), x = X(p), y = Y(p), r = ballR(it.a.el);
        const c = col(it.a.el);
        el('circle', { cx: x, cy: y, r, fill: g(it.a.el), stroke: shade(c, -0.65), 'stroke-width': Math.max(0.3, sc * 0.008), 'stroke-opacity': 0.25 }, root);
        el('circle', { cx: x, cy: y, r, fill: 'url(#m3d-bounce)' }, root);
        el('ellipse', { cx: x - r * 0.36, cy: y - r * 0.4, rx: r * 0.34, ry: r * 0.24, fill: 'url(#m3d-spec)', transform: `rotate(-35 ${x - r * 0.36} ${y - r * 0.4})` }, root);
        el('circle', { cx: x - r * 0.38, cy: y - r * 0.42, r: r * 0.13, fill: 'url(#m3d-spec)' }, root);
        const f = fog(it.z);
        if (f > 0.005) el('circle', { cx: x, cy: y, r, fill: '#0b1020', 'fill-opacity': f.toFixed(3) }, root);
      } else {
        const pc = P.get(it.i), qc = P.get(it.j), ai = model.atoms[it.i], aj = model.atoms[it.j];
        // 棒は球の表面から出す（球の中に入っている部分まで描くと、奥の球が透けて見える）
        const d3 = [qc[0] - pc[0], qc[1] - pc[1], qc[2] - pc[2]];
        const L3 = Math.hypot(...d3) || 1;
        const ri = Math.min(ballR(ai.el) / sc * 0.97, L3 * 0.45), rj = Math.min(ballR(aj.el) / sc * 0.97, L3 * 0.45);
        const p = pc.map((v, k) => v + d3[k] / L3 * ri), q = qc.map((v, k) => v - d3[k] / L3 * rj);
        const m = [(pc[0] + qc[0]) / 2, (pc[1] + qc[1]) / 2];
        const x1 = X(p), y1 = Y(p), x2 = X(q), y2 = Y(q);
        const dx = x2 - x1, dy = y2 - y1, dl = Math.hypot(dx, dy) || 1;
        // 円柱らしく見せる: 棒の幅方向に、光の当たる側（左上）から反対側へ明暗をつける
        let nx = -dy / dl, ny = dx / dl;
        if (nx + ny > 0) { nx = -nx; ny = -ny; }
        const w = stick * 1.0;
        const segs = col(ai.el) === col(aj.el) ? [[[x1, y1], [x2, y2], col(ai.el)]] : [[[x1, y1], [X(m), Y(m)], col(ai.el)], [[X(m), Y(m)], [x2, y2], col(aj.el)]];
        const f = fog(it.z);
        for (const [[ax, ay], [bx2, by2], c] of segs) {
          const id = 'm3d-st' + (gid++);
          const mx = (ax + bx2) / 2, my = (ay + by2) / 2;
          const lg = el('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: mx + nx * w, y1: my + ny * w, x2: mx - nx * w, y2: my - ny * w }, defs);
          el('stop', { offset: '0', 'stop-color': shade(c, -0.45) }, lg);
          el('stop', { offset: '0.18', 'stop-color': shade(c, 0.15) }, lg);
          el('stop', { offset: '0.32', 'stop-color': shade(c, 0.75) }, lg);
          el('stop', { offset: '0.46', 'stop-color': shade(c, 0.1) }, lg);
          el('stop', { offset: '0.8', 'stop-color': shade(c, -0.4) }, lg);
          el('stop', { offset: '1', 'stop-color': shade(c, -0.62) }, lg);
          const pts = [[ax + nx * w, ay + ny * w], [bx2 + nx * w, by2 + ny * w], [bx2 - nx * w, by2 - ny * w], [ax - nx * w, ay - ny * w]].map(v => v.map(t => t.toFixed(2)).join(',')).join(' ');
          el('polygon', { points: pts, fill: `url(#${id})` }, root);
          if (f > 0.005) el('polygon', { points: pts, fill: '#0b1020', 'fill-opacity': f.toFixed(3) }, root);
        }
      }
    }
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

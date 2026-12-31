// =========================================================
// 立体構造ファイル（CIF / PDB / XYZ / MOL・SDF）を読む
//  - CIF: 結晶の格子と対称操作から、分子がつながった形になるまで原子を集める
//  - 結合は原子どうしの距離（共有結合半径の和 + 0.45 Å 以内）で決める
//  - 構造式にするときの二重結合・三重結合は、原子の価数と結合の長さから推定する
// =========================================================
const StructIO = (() => {
  const COV = {
    H: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02, Br: 1.20, I: 1.39,
    Se: 1.20, Te: 1.38, As: 1.19, Ge: 1.20, Sn: 1.39, Al: 1.21, Ga: 1.22, Be: 0.96, Mg: 1.41,
    Fe: 1.32, Co: 1.26, Ni: 1.24, Cu: 1.32, Zn: 1.22, Ru: 1.46, Rh: 1.42, Pd: 1.39, Ag: 1.45, Pt: 1.36, Au: 1.36, Hg: 1.32,
    Ti: 1.60, V: 1.53, Cr: 1.39, Mn: 1.39, Mo: 1.54, W: 1.62, Ir: 1.41, Os: 1.44, Re: 1.51, Zr: 1.75,
  };
  // イオン結合で結晶をつくる元素（距離が近くても結合線は引かない）
  const IONIC = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Ca', 'Sr', 'Ba']);
  const cov = e => COV[e] || 1.5;
  const num = s => parseFloat(String(s).replace(/\(.*\)$/, ''));
  const elemOf = s => {
    const m = String(s).match(/^([A-Za-z])([a-z])?/);
    if (!m) return 'C';
    return m[1].toUpperCase() + (m[2] || '');
  };

  // 距離から結合を見つける（格子で区切って速く探す）
  function perceiveBonds(atoms) {
    const bonds = [];
    const cell = 3.2, grid = new Map();
    const key = (i, j, k) => i + ',' + j + ',' + k;
    atoms.forEach((a, n) => {
      const k = key(Math.floor(a.x / cell), Math.floor(a.y / cell), Math.floor(a.z / cell));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(n);
    });
    atoms.forEach((a, n) => {
      if (IONIC.has(a.el)) return;
      const gx = Math.floor(a.x / cell), gy = Math.floor(a.y / cell), gz = Math.floor(a.z / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const m of grid.get(key(gx + dx, gy + dy, gz + dz)) || []) {
          if (m <= n) continue;
          const b = atoms[m];
          if (IONIC.has(b.el) || (a.el === 'H' && b.el === 'H')) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
          if (d > 0.4 && d < cov(a.el) + cov(b.el) + 0.45) bonds.push([n, m, 1]);
        }
      }
    });
    // 水素は 1 本だけ（いちばん近い相手）。ホウ素クラスターの架橋水素は 2 本まで
    const hb = new Map();
    bonds.forEach((b, k) => {
      for (const [h, o] of [[b[0], b[1]], [b[1], b[0]]]) if (atoms[h].el === 'H') {
        if (!hb.has(h)) hb.set(h, []);
        hb.get(h).push({ k, d: Math.hypot(atoms[h].x - atoms[o].x, atoms[h].y - atoms[o].y, atoms[h].z - atoms[o].z), o });
      }
    });
    const drop = new Set();
    for (const list of hb.values()) {
      list.sort((p, q) => p.d - q.d);
      const keep = list.length >= 2 && atoms[list[0].o].el === 'B' && atoms[list[1].o].el === 'B' && list[1].d < list[0].d + 0.35 ? 2 : 1;
      list.slice(keep).forEach(x => drop.add(x.k));
    }
    return bonds.filter((_, k) => !drop.has(k));
  }

  // ---------- PDB ----------
  function parsePDB(text) {
    const atoms = [], serial = new Map();
    for (const line of text.split(/\r?\n/)) {
      if (/^ENDMDL/.test(line)) break;           // いくつもモデルがあるときは最初だけ
      if (!/^(ATOM  |HETATM)/.test(line)) continue;
      const alt = line[16];
      if (alt && alt !== ' ' && alt !== 'A') continue;
      const name = line.slice(12, 16).trim();
      let e = line.slice(76, 78).trim();
      if (!e) e = name.replace(/[^A-Za-z]/g, '').slice(0, /^[A-Z]{2}/.test(name) && line[12] !== ' ' ? 2 : 1);
      e = e.length > 1 ? e[0].toUpperCase() + e.slice(1).toLowerCase() : e.toUpperCase();
      const res = line.slice(17, 20).trim();
      if (res === 'HOH' || res === 'WAT') continue; // 結晶水は省く
      serial.set(parseInt(line.slice(6, 11), 10), atoms.length);
      atoms.push({ el: e, x: num(line.slice(30, 38)), y: num(line.slice(38, 46)), z: num(line.slice(46, 54)) });
    }
    // CONECT があれば結合と次数をそこから読む（同じ相手を 2 回書くと二重結合、という慣例）
    const tally = new Map();
    for (const line of text.split(/\r?\n/)) {
      if (!/^CONECT/.test(line)) continue;
      const i = serial.get(parseInt(line.slice(6, 11), 10));
      if (i === undefined) continue;
      for (let c = 11; c < 31; c += 5) {
        const j = serial.get(parseInt(line.slice(c, c + 5), 10));
        if (j === undefined || j === i) continue;
        const key = i * 1e6 + j;
        tally.set(key, (tally.get(key) || 0) + 1);
      }
    }
    if (!tally.size) return { atoms };
    const order = new Map();
    for (const [key, k] of tally) { const i = Math.floor(key / 1e6), j = key % 1e6; const u = Math.min(i, j) * 1e6 + Math.max(i, j); order.set(u, Math.max(order.get(u) || 0, k)); }
    // 距離から決めた結合（タンパク質など CONECT が一部だけの場合）に、CONECT の結合と次数を重ねる
    const bonds = perceiveBonds(atoms).map(([i, j]) => [i, j, 1]);
    const have = new Map(bonds.map((b, k) => [Math.min(b[0], b[1]) * 1e6 + Math.max(b[0], b[1]), k]));
    for (const [u, k] of order) {
      const i = Math.floor(u / 1e6), j = u % 1e6, o = Math.min(3, k);
      if (have.has(u)) bonds[have.get(u)][2] = o; else bonds.push([i, j, o]);
    }
    return { atoms, bonds, orders: [...order.values()].some(o => o > 1) };
  }

  // ---------- XYZ ----------
  function parseXYZ(text) {
    const L = text.split(/\r?\n/);
    const n = parseInt(L[0], 10);
    const atoms = [];
    for (let i = 2; i < L.length && atoms.length < (n || Infinity); i++) {
      const t = L[i].trim().split(/\s+/);
      if (t.length < 4) continue;
      atoms.push({ el: elemOf(t[0]), x: +t[1], y: +t[2], z: +t[3] });
    }
    return { atoms };
  }

  // ---------- MOL / SDF (V2000) ----------
  function parseMOL(text) {
    const L = text.split(/\r?\n/);
    const c = L[3] || '';
    const na = parseInt(c.slice(0, 3), 10), nb = parseInt(c.slice(3, 6), 10);
    if (!(na > 0)) throw new Error('MOL ファイルの原子数が読めません');
    const atoms = [], bonds = [];
    for (let i = 0; i < na; i++) {
      const l = L[4 + i];
      atoms.push({ el: elemOf(l.slice(31, 34).trim()), x: +l.slice(0, 10), y: +l.slice(10, 20), z: +l.slice(20, 30) });
    }
    for (let i = 0; i < nb; i++) {
      const l = L[4 + na + i];
      const o = +l.slice(6, 9);
      bonds.push([+l.slice(0, 3) - 1, +l.slice(3, 6) - 1, o >= 1 && o <= 3 ? o : 1]);
    }
    for (const l of L) {
      if (!/^M {2}CHG/.test(l)) continue;
      const t = l.trim().split(/\s+/).slice(3);
      for (let k = 0; k + 1 < t.length; k += 2) atoms[+t[k] - 1].charge = +t[k + 1];
    }
    return { atoms, bonds, orders: true };
  }

  // ---------- CIF ----------
  function tokenize(text) {
    const toks = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line[0] === ';') {        // 複数行の文字列
        const buf = [line.slice(1)];
        while (++i < lines.length && lines[i][0] !== ';') buf.push(lines[i]);
        toks.push({ v: buf.join('\n'), q: true });
        continue;
      }
      const re = /'((?:[^']|'(?=\S))*)'(?=\s|$)|"((?:[^"]|"(?=\S))*)"(?=\s|$)|(#.*)|(\S+)/g;
      let m;
      while ((m = re.exec(line))) {
        if (m[3] !== undefined) break;
        if (m[1] !== undefined) toks.push({ v: m[1], q: true });
        else if (m[2] !== undefined) toks.push({ v: m[2], q: true });
        else toks.push({ v: m[4], q: false });
      }
    }
    return toks;
  }
  function parseCIFData(text) {
    const toks = tokenize(text);
    const items = {}, loops = [];
    let i = 0, blocks = 0;
    while (i < toks.length) {
      const t = toks[i];
      const lv = t.q ? '' : t.v.toLowerCase();
      if (lv.startsWith('data_')) { if (++blocks > 1) break; i++; continue; }  // 最初の結晶だけ
      if (lv === 'loop_') {
        i++;
        const names = [];
        while (i < toks.length && !toks[i].q && toks[i].v[0] === '_') names.push(toks[i++].v.toLowerCase());
        const rows = [];
        let row = [];
        while (i < toks.length && (toks[i].q || !(toks[i].v[0] === '_' || /^(loop_|data_|save_)/i.test(toks[i].v)))) {
          row.push(toks[i++].v);
          if (row.length === names.length) { rows.push(row); row = []; }
        }
        loops.push({ names, rows });
        continue;
      }
      if (!t.q && t.v[0] === '_') { items[lv] = toks[i + 1] ? toks[i + 1].v : ''; i += 2; continue; }
      i++;
    }
    const loopWith = name => loops.find(l => l.names.includes(name));
    return { items, loops, loopWith };
  }
  // "x+1/2,-y,z" のような対称操作を [行列, 平行移動] に
  function parseSymop(s) {
    const parts = s.toLowerCase().replace(/\s/g, '').split(',');
    if (parts.length !== 3) return null;
    return parts.map(p => {
      const r = [0, 0, 0];
      let t = 0;
      const re = /([+-]?)(\d*\.?\d*(?:\/\d+)?)\*?([xyz]?)/g;
      let m;
      while ((m = re.exec(p)) && m[0] !== '') {
        const sign = m[1] === '-' ? -1 : 1;
        let v = 1;
        if (m[2]) { const [a, b] = m[2].split('/'); v = b ? +a / +b : +a; }
        if (m[3]) r['xyz'.indexOf(m[3])] += sign * v;
        else t += sign * v;
      }
      return { r, t };
    });
  }
  function parseCIF(text) {
    const D = parseCIFData(text);
    const it = D.items;
    const a = num(it._cell_length_a), b = num(it._cell_length_b), c = num(it._cell_length_c);
    const al = num(it._cell_angle_alpha || 90) * Math.PI / 180, be = num(it._cell_angle_beta || 90) * Math.PI / 180, ga = num(it._cell_angle_gamma || 90) * Math.PI / 180;
    const site = D.loopWith('_atom_site_fract_x') || D.loopWith('_atom_site.fract_x');
    const cart = D.loopWith('_atom_site_cartn_x') || D.loopWith('_atom_site.cartn_x');
    if (!site && cart) return parseMMCIF(cart);
    if (!site || !(a > 0)) throw new Error('CIF に原子の位置（_atom_site_fract_x）や格子定数が見つかりません');
    const col = (loop, ...names) => { for (const n of names) { const k = loop.names.indexOf(n); if (k >= 0) return k; } return -1; };
    const S = site;
    const kx = col(S, '_atom_site_fract_x', '_atom_site.fract_x'), ky = col(S, '_atom_site_fract_y', '_atom_site.fract_y'), kz = col(S, '_atom_site_fract_z', '_atom_site.fract_z');
    const kt = col(S, '_atom_site_type_symbol', '_atom_site.type_symbol'), kl = col(S, '_atom_site_label', '_atom_site.label');
    const kd = col(S, '_atom_site_disorder_group', '_atom_site.disorder_group'), ko = col(S, '_atom_site_occupancy', '_atom_site.occupancy');
    // 分率座標 → デカルト座標（Å）
    const cg = Math.cos(ga), sg = Math.sin(ga), ca = Math.cos(al), cb = Math.cos(be);
    const v = Math.sqrt(1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg);
    const M = [[a, b * cg, c * cb], [0, b * sg, c * (ca - cb * cg) / sg], [0, 0, c * v / sg]];
    const toC = f => [0, 1, 2].map(i => M[i][0] * f[0] + M[i][1] * f[1] + M[i][2] * f[2]);
    const asym = [];
    for (const r of S.rows) {
      const dg = kd >= 0 ? r[kd] : '.';
      if (dg !== '.' && dg !== '?' && Math.abs(+dg) !== 1) continue;  // 乱れ（ディスオーダー）は 1 つ目だけ
      if (ko >= 0 && num(r[ko]) < 0.3 && (dg === '.' || dg === '?')) continue;
      const e = elemOf(kt >= 0 && r[kt] !== '?' && r[kt] !== '.' ? r[kt] : r[kl]);
      const f = [num(r[kx]), num(r[ky]), num(r[kz])];
      if (f.some(Number.isNaN)) continue;
      asym.push({ el: e, f });
    }
    if (!asym.length) throw new Error('CIF に原子がありません');
    const opLoop = D.loopWith('_symmetry_equiv_pos_as_xyz') || D.loopWith('_space_group_symop_operation_xyz') || D.loopWith('_space_group_symop.operation_xyz');
    let ops = [];
    if (opLoop) {
      const k = col(opLoop, '_symmetry_equiv_pos_as_xyz', '_space_group_symop_operation_xyz', '_space_group_symop.operation_xyz');
      ops = opLoop.rows.map(r => parseSymop(r[k])).filter(Boolean);
    }
    if (!ops.length) ops = [parseSymop('x,y,z')];
    const wrap = x => x - Math.floor(x + 1e-6);
    // 単位格子の中の全原子（対称操作で増やし、重なりを除く）
    const U = [];
    asym.forEach((s, ai) => {
      for (const op of ops) {
        const f = op.map(o => wrap(o.r[0] * s.f[0] + o.r[1] * s.f[1] + o.r[2] * s.f[2] + o.t));
        const dup = U.some(u => {
          const d = u.f.map((x, k) => { const t = x - f[k]; return t - Math.round(t); });
          return Math.hypot(...toC(d)) < 0.35;
        });
        if (!dup) U.push({ el: s.el, f, asym: ai });
      }
    });
    const linked = (e1, e2, d) => !IONIC.has(e1) && !IONIC.has(e2) && !(e1 === 'H' && e2 === 'H') && d > 0.4 && d < cov(e1) + cov(e2) + 0.45;
    // 結晶の非対称単位から始めて、結合をたどって分子をまるごと集める
    const out = [], placed = new Map();   // key: 単位格子の番号 + 格子の位置
    const covered = new Set();
    const LIMIT = 3000;
    let capped = false;
    for (let ai = 0; ai < asym.length; ai++) {
      if (covered.has(ai)) continue;
      // この原子と同じ場所にある単位格子の原子（重なりで消えた場合も、いちばん近いもの）
      let startU = 0, bd = Infinity;
      U.forEach((u, k) => { const d = Math.hypot(...toC(u.f.map((x, m) => { const t = x - asym[ai].f[m]; return t - Math.round(t); }))); if (d < bd) { bd = d; startU = k; } });
      const s0 = asym[ai].f;
      const queue = [{ u: startU, f: [U[startU].f[0] + Math.round(s0[0] - U[startU].f[0]), U[startU].f[1] + Math.round(s0[1] - U[startU].f[1]), U[startU].f[2] + Math.round(s0[2] - U[startU].f[2])] }];
      const kf = q => q.u + ':' + q.f.map((x, k) => Math.round(x - U[q.u].f[k])).join(',');
      if (placed.has(kf(queue[0]))) { covered.add(ai); continue; }
      placed.set(kf(queue[0]), out.length);
      out.push({ el: U[startU].el, f: queue[0].f });
      covered.add(U[startU].asym);
      while (queue.length) {
        const q = queue.shift();
        const e1 = U[q.u].el;
        for (let ui = 0; ui < U.length; ui++) {
          const d = U[ui].f.map((x, k) => { const t = x - q.f[k]; return t - Math.round(t); });
          const dist = Math.hypot(...toC(d));
          if (!linked(e1, U[ui].el, dist)) continue;
          const nf = q.f.map((x, k) => x + d[k]);
          const nq = { u: ui, f: nf };
          const k = kf(nq);
          if (placed.has(k)) continue;
          if (out.length >= LIMIT) { capped = true; break; }
          placed.set(k, out.length);
          out.push({ el: U[ui].el, f: nf });
          covered.add(U[ui].asym);
          queue.push(nq);
        }
        if (capped) break;
      }
      if (capped) break;
    }
    const atoms = out.map(o => { const p = toC(o.f); return { el: o.el, x: p[0], y: p[1], z: p[2] }; });
    return { atoms, capped, name: it._chemical_formula_sum || '' };
  }
  // タンパク質の mmCIF（デカルト座標）
  function parseMMCIF(loop) {
    const k = n => loop.names.indexOf('_atom_site.' + n);
    const kx = k('cartn_x'), ky = k('cartn_y'), kz = k('cartn_z'), kt = k('type_symbol'), kr = k('label_comp_id'), km = k('pdbx_pdb_model_num'), ka = k('label_alt_id');
    const atoms = [];
    const m0 = km >= 0 && loop.rows[0] ? loop.rows[0][km] : null;
    for (const r of loop.rows) {
      if (km >= 0 && r[km] !== m0) continue;
      if (ka >= 0 && r[ka] !== '.' && r[ka] !== 'A') continue;
      if (kr >= 0 && (r[kr] === 'HOH' || r[kr] === 'WAT')) continue;
      atoms.push({ el: elemOf(kt >= 0 ? r[kt] : 'C'), x: num(r[kx]), y: num(r[ky]), z: num(r[kz]) });
    }
    return { atoms };
  }

  // ファイルを読んで { atoms:[{el,x,y,z}], bonds:[[i,j,order]] }（Å）を返す
  function parse(text, filename) {
    const ext = (filename.match(/\.([^.]+)$/) || [])[1].toLowerCase();
    let r;
    if (ext === 'pdb' || ext === 'ent') r = parsePDB(text);
    else if (ext === 'cif' || ext === 'mmcif') r = parseCIF(text);
    else if (ext === 'xyz') r = parseXYZ(text);
    else if (ext === 'mol' || ext === 'sdf' || ext === 'mdl') r = parseMOL(text);
    else throw new Error('対応していない形式です');
    if (!r.atoms.length) throw new Error('原子が見つかりませんでした');
    if (!r.bonds) r.bonds = perceiveBonds(r.atoms);
    return r;
  }
  const isStructFile = name => /\.(pdb|ent|cif|mmcif|xyz|mol|sdf|mdl)$/i.test(name);

  // ---------------------------------------------------------
  // 構造式用に結合次数を推定する
  //  水素が入っているとき: 価数（C 4, N 3, O 2 …）から足りない分を二重結合に
  //  水素がないとき（X 線結晶構造など）: 結合の角度と長さから sp2 / sp を判断
  // ---------------------------------------------------------
  const VAL = { C: 4, N: 3, O: 2, S: 2, P: 3, B: 3, Si: 4 };
  function assignOrders(atoms, bonds) {
    const n = atoms.length;
    const nb = atoms.map(() => []);
    bonds.forEach(([i, j], k) => { nb[i].push({ o: j, k }); nb[j].push({ o: i, k }); });
    const hasH = atoms.some(a => a.el === 'H');
    const len = k => { const [i, j] = bonds[k]; const p = atoms[i], q = atoms[j]; return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); };
    const ang = (c, i, j) => {
      const p = atoms[c], a = atoms[i], b = atoms[j];
      const u = [a.x - p.x, a.y - p.y, a.z - p.z], v = [b.x - p.x, b.y - p.y, b.z - p.z];
      return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180 / Math.PI;
    };
    const can = new Set(['C', 'N', 'O', 'S']);
    const need = atoms.map((a, i) => {
      if (!can.has(a.el)) return 0;
      const deg = nb[i].length;
      if (nb[i].some(x => !can.has(atoms[x.o].el) && atoms[x.o].el !== 'H' && atoms[x.o].el !== 'F' && atoms[x.o].el !== 'Cl' && atoms[x.o].el !== 'Br' && atoms[x.o].el !== 'I')) {
        // 金属やホウ素につながる原子は推定しない
        if (a.el !== 'C') return 0;
      }
      if (hasH) return Math.max(0, (a.el === 'S' && deg > 2 ? 0 : VAL[a.el]) - deg);
      // 水素がない構造: 形から判断
      if (deg >= 4) return 0;
      if (deg === 3) {
        if (a.el !== 'C') return 0;
        const s = ang(i, nb[i][0].o, nb[i][1].o) + ang(i, nb[i][0].o, nb[i][2].o) + ang(i, nb[i][1].o, nb[i][2].o);
        return s > 350 ? 1 : 0;
      }
      if (deg === 2) {
        const t = ang(i, nb[i][0].o, nb[i][1].o);
        if (t > 165) return a.el === 'C' ? 2 : 1;
        if (a.el === 'C') return t > 112 ? 1 : 0;
        if (a.el === 'N') return t > 112 && Math.min(len(nb[i][0].k), len(nb[i][1].k)) < 1.38 ? 1 : 0;
        return 0;
      }
      if (deg === 1) {
        const d = len(nb[i][0].k), o = atoms[nb[i][0].o].el;
        if (a.el === 'O') return d < 1.30 ? 1 : 0;
        if (a.el === 'S') return d < 1.70 ? 1 : 0;
        if (a.el === 'N') return d < 1.20 ? 2 : d < 1.32 ? 1 : 0;
        if (a.el === 'C') return (o === 'C' && d < 1.25) || (o === 'N' && d < 1.20) ? 2 : 0;
      }
      return 0;
    });
    const order = bonds.map(b => b[2] || 1);
    // 足りない原子どうしを結ぶ（相手の候補が少ない原子から決めると芳香環もきれいに決まる）
    for (let round = 0; round < 3; round++) {
      let changed = true;
      while (changed) {
        changed = false;
        const cand = i => nb[i].filter(x => need[x.o] > 0 && order[x.k] < 3);
        let best = -1, bc = Infinity;
        for (let i = 0; i < n; i++) if (need[i] > 0) { const c = cand(i).length; if (c > 0 && c < bc) { bc = c; best = i; } }
        if (best < 0) break;
        const opts = cand(best).sort((p, q) => (cand(p.o).length - cand(q.o).length) || (len(p.k) - len(q.k)));
        const pick = opts[0];
        order[pick.k]++;
        need[best]--; need[pick.o]--;
        changed = true;
      }
    }
    return order;
  }

  return { parse, isStructFile, perceiveBonds, assignOrders };
})();

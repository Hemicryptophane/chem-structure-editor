'use strict';

/* =========================================================
 * BoronDraw  ステップ1: 描画の土台
 *  - 原子と結合（単・二重・三重）を描く
 *  - 選択・移動・削除
 *  - 元に戻す / やり直し
 * ========================================================= */

// ---------- 見た目の設定 ----------
// 座標や長さの単位はすべて pt（1/72インチ）。印刷・論文の実寸と同じ。
// 値は ACS Document 1996（ACS系の論文で標準の書式）に合わせている。
const STYLE_PRESETS = {
  ACS1996: {
    bondLength: 14.4,    // 結合の長さ 0.2 inch = 14.4 pt
    lineWidth: 0.6,      // 線の太さ 0.6 pt
    boldWidth: 2.0,      // 太線（くさび等）の太さ 2.0 pt（今後使用）
    bondSpacing: 0.18,   // 二重結合の間隔 = 結合長の18%
    marginWidth: 1.6,    // 原子記号まわりの余白 1.6 pt
    hashSpacing: 2.5,    // 破線くさびの間隔 2.5 pt（今後使用）
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontSize: 10,        // 原子記号 Arial 10 pt
    // 矢印（ChemDraw の ACS Document 1996 の既定値: 頭の長さ = 線幅×10、幅 = 線幅×2.5×2、くびれ 87.5%）
    arrowHeadLength: 6.0,
    arrowHeadHalfWidth: 1.5,
    arrowHeadCenter: 0.875,
    arrowLength: 43.2,   // クリックしたときの矢印の長さ（結合長の3倍）
    arrowGap: 1.6,       // 平衡・逆合成矢印の2本の線の間隔の半分
  },
  // 以下は ChemDraw に入っている各出版社のスタイルシートの値（ChemDraw ユーザーガイドより）。
  // 矢印の大きさは ACS と同じ比率を使う
  Wiley: {   // Wiley Document（Angew. Chem.、Chem. Eur. J. など Wiley-VCH）
    bondLength: 17, lineWidth: 0.75, boldWidth: 2.6, bondSpacing: 0.18, marginWidth: 2, hashSpacing: 2.6,
    fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 12,
  },
  RSC: {     // RSC（結合 0.43 cm、線 0.016 cm、太線 0.056 cm、余白 0.044 cm、破線 0.062 cm、Arial 9 pt）
    bondLength: 12.19, lineWidth: 0.454, boldWidth: 1.587, bondSpacing: 0.20, marginWidth: 1.247, hashSpacing: 1.758,
    fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 9,
  },
};
const STYLE_NAMES = { ACS1996: 'ACS 1996', Wiley: 'Wiley', RSC: 'RSC' };
// 矢印などの長さは線幅に比例させて、各スタイルの値を補う
for (const [k, p] of Object.entries(STYLE_PRESETS)) {
  if (k === 'ACS1996') continue;
  const a = STYLE_PRESETS.ACS1996, r = p.lineWidth / a.lineWidth;
  Object.assign(p, {
    arrowHeadLength: a.arrowHeadLength * r, arrowHeadHalfWidth: a.arrowHeadHalfWidth * r, arrowHeadCenter: a.arrowHeadCenter,
    arrowLength: p.bondLength * 3, arrowGap: a.arrowGap * r,
  }, { ...p });
}
let styleName = 'ACS1996';
const style = { ...STYLE_PRESETS.ACS1996 };

// ---------- 画面の表示（拡大率とスクロール位置） ----------
const PX_PER_PT = 96 / 72;                    // 100% = 実寸
const view = { zoom: 2, ox: 0, oy: 0 };       // zoom は実寸に対する倍率
const scale = () => view.zoom * PX_PER_PT;    // 1 pt が画面で何 px か
const u = px => px / scale();                 // 画面上の px を pt に換算（当たり判定やハンドルの大きさ用）
const hu = px => u(window.lastPointerTouch ? px * 1.8 : px);   // 当たり判定用: 指で触るときは広めにする

// ---------- 原子価（暗黙の水素の数を求めるため） ----------
const VALENCE = { C: 4, N: 3, O: 2, S: 2, P: 3, F: 1, Cl: 1, Br: 1, I: 1, H: 1, B: 3 };

// ---------- データ ----------
let mol = { atoms: [], bonds: [], arrows: [], texts: [], brackets: [], shapes: [], fills: [] };
let nextId = 1;
const undoStack = [];
const redoStack = [];

// ---------- 操作の状態 ----------
let tool = { kind: 'bond', order: 1, el: 'C', size: 6, aromatic: true, arrow: 'reaction', color: '#000000', effect: 'none' };
let hover = null;            // { type: 'atom'|'bond', id }
let drag = null;             // ドラッグ中の情報
let selection = new Set();   // 'a12' / 'b5' のような文字列
let pointer = null;          // マウスの現在位置（環のプレビュー用）
let selBox = null;            // 選択範囲の枠（回転パネルの位置に使う）
let rotateHandle = null;     // 回転ハンドルの位置
let scaleHandle = null;      // 拡大縮小ハンドルの位置
let textBoxes = new Map();   // テキストの表示範囲（当たり判定用）
let editing = null;          // 入力中のテキスト { id, isNew }
let editing_sizeChanged = false;
let editing_pendingFont = null;
let editing_pendingSize = null;

const svg = document.getElementById('canvas');
const NS = 'http://www.w3.org/2000/svg';

// =========================================================
// データ操作
// =========================================================
const atomById = id => mol.atoms.find(a => a.id === id);
const bondById = id => mol.bonds.find(b => b.id === id);
const bondsOf = id => mol.bonds.filter(b => b.a === id || b.b === id);
const otherEnd = (bond, id) => (bond.a === id ? bond.b : bond.a);
const arrowById = id => mol.arrows.find(a => a.id === id);
const textById = id => mol.texts.find(t => t.id === id);
const bracketById = id => mol.brackets.find(b => b.id === id);
const shapeById = id => mol.shapes.find(s => s.id === id);
const fillById = id => mol.fills.find(f => f.id === id);
const findBond = (a, b) => mol.bonds.find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a));

// フォント: 図全体（mol.font）と、テキストごと（t.font）。基本は Arial
const FONTS = {
  'Arial': 'Arial, Helvetica, sans-serif',
  'Helvetica': 'Helvetica, Arial, sans-serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  'Georgia': 'Georgia, "Times New Roman", serif',
  'Verdana': 'Verdana, Arial, sans-serif',
  'Courier New': '"Courier New", Courier, monospace',
  'Hiragino Sans': '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif',
  'Hiragino Mincho ProN': '"Hiragino Mincho ProN", "Yu Mincho", serif',
};
const docFont = () => FONTS[mol.font] || FONTS.Arial;
const textFont = t => FONTS[(t && t.font) || mol.font] || FONTS.Arial;

function addAtom(x, y, el = 'C') {
  const atom = { id: nextId++, x, y, el };
  mol.atoms.push(atom);
  return atom;
}

function addBond(a, b, order = 1) {
  if (a === b) return null;
  const existing = findBond(a, b);
  if (existing) { existing.order = order; return existing; }
  const bond = { id: nextId++, a, b, order };
  mol.bonds.push(bond);
  return bond;
}

function deleteAtom(id) {
  mol.bonds = mol.bonds.filter(b => b.a !== id && b.b !== id);
  mol.atoms = mol.atoms.filter(a => a.id !== id);
}

function deleteBond(id) {
  const bond = bondById(id);
  if (!bond) return;
  mol.bonds = mol.bonds.filter(b => b.id !== id);
  // 結合を消して孤立した炭素は一緒に消す（ChemDrawと同じ挙動）
  for (const aid of [bond.a, bond.b]) {
    const atom = atomById(aid);
    if (atom && atom.el === 'C' && bondsOf(aid).length === 0) deleteAtom(aid);
  }
}

function addArrow(p1, p2, kind) {
  const ar = { id: nextId++, kind, p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y } };
  if (tool.arrowWidth && tool.arrowWidth !== 1) ar.w = tool.arrowWidth;
  mol.arrows.push(ar);
  return ar;
}

function deleteArrow(id) {
  mol.arrows = mol.arrows.filter(a => a.id !== id);
}

// 当たり判定の結果（原子・結合・矢印）を削除する
function deleteHit(hit) {
  if (hit.type === 'atom') deleteAtom(hit.id);
  else if (hit.type === 'bond') deleteBond(hit.id);
  else if (hit.type === 'arrow') deleteArrow(hit.id);
  else if (hit.type === 'text') deleteText(hit.id);
  else if (hit.type === 'bracket') deleteBracket(hit.id);
  else if (hit.type === 'shape') deleteShape(hit.id);
  else if (hit.type === 'fill') deleteFill(hit.id);
}

function deleteFill(id) {
  mol.fills = mol.fills.filter(f => f.id !== id);
}

// 環の塗りつぶし: 原子や結合が消えて環でなくなったものを取り除く
function pruneFills() {
  mol.fills = mol.fills.filter(f => f.atoms.every(id => atomById(id)) &&
    f.atoms.every((id, i) => bondBetween(id, f.atoms[(i + 1) % f.atoms.length])));
}

// 動かしている原子が別の原子に重なったら、その組を返す（離したときにくっつける）
function mergeTargets() {
  const moving = selectedAtomIds();
  if (!moving.size) return [];
  const thr = style.bondLength * 0.4, pairs = [], used = new Set();
  for (const id of moving) {
    const a = atomById(id);
    if (!a) continue;
    let best = null, bd = thr;
    for (const t of mol.atoms) {
      if (moving.has(t.id) || used.has(t.id) || bondBetween(a.id, t.id)) continue;
      const d = dist(a, t);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) { pairs.push([a, best]); used.add(best.id); }
  }
  return pairs;
}
// 原子 a を原子 t にくっつける: a の結合を t に付け替えて a を消す
function mergeAtoms(a, t) {
  if (t.el === 'C' && !t.label && (a.el !== 'C' || a.label)) {
    for (const k of ['el', 'label', 'charge', 'color']) if (a[k] !== undefined) t[k] = a[k];
  }
  for (const b of bondsOf(a.id)) {
    const other = b.a === a.id ? b.b : b.a;
    if (other === t.id || bondBetween(other, t.id)) { mol.bonds = mol.bonds.filter(x => x !== b); continue; }
    if (b.a === a.id) b.a = t.id; else b.b = t.id;
  }
  for (const f of mol.fills) f.atoms = f.atoms.map(id => id === a.id ? t.id : id);
  mol.atoms = mol.atoms.filter(x => x !== a);
  selection.delete('a' + a.id);
}

function bondBetween(a, b) {
  return mol.bonds.find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a));
}

function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += p.x * q.y - q.x * p.y; }
  return Math.abs(s) / 2;
}

function pointInPolygon(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// 点 p を囲む一番小さい環（原子 id の並び）を探す
function ringAt(p) {
  const adj = new Map(mol.atoms.map(a => [a.id, []]));
  for (const b of mol.bonds) { adj.get(b.a)?.push(b.b); adj.get(b.b)?.push(b.a); }
  const seen = new Set();
  let best = null, bestArea = Infinity;
  for (const b of mol.bonds) {
    // 結合 b を使わずに b.a から b.b への最短経路 → 環
    const prev = new Map([[b.a, null]]);
    const queue = [b.a];
    while (queue.length && !prev.has(b.b)) {
      const v = queue.shift();
      for (const w of adj.get(v) || []) {
        if (prev.has(w) || (v === b.a && w === b.b)) continue;
        prev.set(w, v); queue.push(w);
      }
    }
    if (!prev.has(b.b)) continue;
    const ring = [];
    for (let v = b.b; v !== null; v = prev.get(v)) ring.push(v);
    if (ring.length < 3 || ring.length > 20) continue;
    const key = [...ring].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const pts = ring.map(atomById);
    if (!pointInPolygon(p, pts)) continue;
    const area = polygonArea(pts);
    if (area < bestArea) { bestArea = area; best = ring; }
  }
  return best;
}

const ringKey = ring => [...ring].sort((x, y) => x - y).join(',');

function deleteShape(id) {
  mol.shapes = mol.shapes.filter(s => s.id !== id);
}

function deleteBracket(id) {
  mol.brackets = mol.brackets.filter(b => b.id !== id);
}

// 括弧の左右の縦線（当たり判定・選択表示用）
function bracketSides(br) {
  const x0 = Math.min(br.p1.x, br.p2.x), x1 = Math.max(br.p1.x, br.p2.x);
  const y0 = Math.min(br.p1.y, br.p2.y), y1 = Math.max(br.p1.y, br.p2.y);
  return { x0, x1, y0, y1, left: [{ x: x0, y: y0 }, { x: x0, y: y1 }], right: [{ x: x1, y: y0 }, { x: x1, y: y1 }] };
}

function deleteText(id) {
  mol.texts = mol.texts.filter(t => t.id !== id);
}

// 電荷を考えた原子価（例: N+ は4、O- は1、C+ / C- は3）
function effectiveValence(atom) {
  const v = VALENCE[atom.el];
  if (v === undefined) return undefined;
  const q = atom.charge || 0;
  if (['N', 'P', 'O', 'S'].includes(atom.el)) return v + q;
  if (atom.el === 'B') return v - q;
  return v - Math.abs(q);   // C、ハロゲン、H
}

function chargeLabel(q) {
  if (!q) return '';
  const n = Math.abs(q);
  return (n > 1 ? n : '') + (q > 0 ? '+' : '\u2212');
}

function implicitH(atom) {
  const v = effectiveValence(atom);
  if (v === undefined) return 0;
  const used = bondsOf(atom.id).reduce((s, b) => s + b.order, 0);
  return Math.max(0, v - used);
}

// =========================================================
// 履歴（元に戻す / やり直し）
// =========================================================
function snapshot() {
  return JSON.stringify({ unit: 'pt', mol, nextId, styleName });
}

function restore(snap) {
  const data = JSON.parse(snap);
  const sn = data.styleName && STYLE_PRESETS[data.styleName] ? data.styleName : 'ACS1996';
  if (sn !== styleName) setStyleValues(sn);
  mol = data.mol;
  if (!mol.arrows) mol.arrows = [];
  if (!mol.texts) mol.texts = [];
  if (!mol.brackets) mol.brackets = [];
  if (!mol.shapes) mol.shapes = [];
  if (!mol.fills) mol.fills = [];
  nextId = data.nextId;
  // 以前の版（px 単位・結合長 40px）で描いたデータを pt 単位に直す
  if (data.unit !== 'pt') {
    const k = 14.4 / 40;
    for (const a of mol.atoms) { a.x *= k; a.y *= k; }
    for (const ar of [...mol.arrows, ...mol.brackets]) for (const q of [ar.p1, ar.p2]) { q.x *= k; q.y *= k; }
    for (const t of mol.texts) { t.x *= k; t.y *= k; }
    for (const sh of mol.shapes) { sh.c.x *= k; sh.c.y *= k; sh.r *= k; }
  }
  selection.clear();
  hover = null;
}

// 変更の直前に呼ぶ
function commit() {
  undoStack.push(snapshot());
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  changed();
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  changed();
}

function changed() {
  localStorage.setItem('chem-editor-autosave', snapshot());
  render();
}

// =========================================================
// 幾何計算
// =========================================================
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const angleOf = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
const deg = d => (d * Math.PI) / 180;

function distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// 原子から新しい結合を伸ばすときの自動の向き
function autoDirection(atom, order) {
  const nbrs = bondsOf(atom.id).map(b => atomById(otherEnd(b, atom.id)));
  if (nbrs.length === 0) return deg(-30);

  const angles = nbrs.map(n => angleOf(atom, n));

  if (nbrs.length === 1) {
    const base = angles[0];
    const existing = bondsOf(atom.id)[0];
    // 三重結合（またはアレン的な二重結合2本）は直線にする
    if (order === 3 || existing.order === 3 || (order === 2 && existing.order === 2)) {
      return base + Math.PI;
    }
    // ジグザグになるように、周囲の原子から遠い方を選ぶ
    const candidates = [base + deg(120), base - deg(120)];
    const nbr = nbrs[0];
    const nbrOthers = bondsOf(nbr.id)
      .map(b => atomById(otherEnd(b, nbr.id)))
      .filter(a => a.id !== atom.id);
    let best = candidates[0], bestScore = -Infinity;
    for (const c of candidates) {
      const p = { x: atom.x + Math.cos(c) * style.bondLength, y: atom.y + Math.sin(c) * style.bondLength };
      const others = mol.atoms.filter(a => a.id !== atom.id);
      const nearest = others.length ? Math.min(...others.map(a => dist(a, p))) : Infinity;
      let score = 0;
      // 他の原子とぶつかる向きは避ける
      if (nearest < style.bondLength * 0.6) score -= 1000;
      // 隣の原子の先の原子と反対側（トランス＝ジグザグ）を優先
      for (const o of nbrOthers) score += dist(o, p);
      // それ以外は横向きのジグザグになる方を優先
      score -= Math.abs(Math.sin(c)) * 0.1;
      if (score > bestScore + 1e-6) { bestScore = score; best = c; }
    }
    return best;
  }

  // 2本以上: いちばん広い隙間の真ん中
  const sorted = angles.map(a => (a + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
  let bestGap = -1, bestMid = 0;
  for (let i = 0; i < sorted.length; i++) {
    const a1 = sorted[i];
    const a2 = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 2 * Math.PI;
    if (a2 - a1 > bestGap) { bestGap = a2 - a1; bestMid = (a1 + a2) / 2; }
  }
  return bestMid;
}

// ドラッグ方向を15°刻みにそろえる
function snapAngle(a) {
  const step = deg(15);
  return Math.round(a / step) * step;
}

// =========================================================
// アルキル鎖（ドラッグした長さだけジグザグに伸ばす）
// =========================================================
function chainPoints(from, p, free, fromAtom) {
  const L = style.bondLength;
  const adv = L * Math.cos(deg(30)), off = L * Math.sin(deg(30));
  let th = angleOf(from, p);
  if (!free) th = snapAngle(th);
  const n = Math.max(1, Math.round(dist(from, p) / adv));
  const ux = Math.cos(th), uy = Math.sin(th);
  // ジグザグの最初の山の向き: 既存の結合から離れる側。なければ上（画面の上方向）に近い側
  const vx = -uy, vy = ux;
  let side = vy <= 0 ? 1 : -1; // 上向き（y が小さい）側を先に
  if (fromAtom && bondsOf(fromAtom.id).length) {
    const score = sd => {
      const q = { x: from.x + ux * adv + vx * off * sd, y: from.y + uy * adv + vy * off * sd };
      return Math.min(...bondsOf(fromAtom.id).map(b => dist(atomById(otherEnd(b, fromAtom.id)), q)));
    };
    side = score(1) >= score(-1) ? 1 : -1;
  }
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const h = i % 2 === 1 ? off * side : 0;
    pts.push({ x: from.x + ux * adv * i + vx * h, y: from.y + uy * adv * i + vy * h });
  }
  return pts;
}

function placeChain(from, fromAtom, pts) {
  let prev = fromAtom || addAtom(from.x, from.y);
  for (const q of pts) {
    const existing = mol.atoms.find(a => a.id !== prev.id && dist(a, q) < style.bondLength * 0.2);
    const a = existing || addAtom(q.x, q.y);
    if (!mol.bonds.some(b => (b.a === prev.id && b.b === a.id) || (b.a === a.id && b.b === prev.id))) addBond(prev.id, a.id, 1);
    prev = a;
  }
}

// =========================================================
// 正二十面体（カルボラン・B12 クラスターなど）
// 頂点を上下にして少し手前に傾けた図。手前の辺は太線、奥の辺は細い灰色
// =========================================================
const ICOSA = (() => {
  const R = 0.8507, zt = 0.9511, zr = 0.4253, tilt = deg(18);
  const V = [[0, 0, zt]];
  for (let i = 0; i < 5; i++) { const a = deg(-90 + 72 * i); V.push([R * Math.cos(a), R * Math.sin(a), zr]); }
  for (let i = 0; i < 5; i++) { const a = deg(-54 + 72 * i); V.push([R * Math.cos(a), R * Math.sin(a), -zr]); }
  V.push([0, 0, -zt]);
  const E = [];
  for (let i = 0; i < 5; i++) {
    const j = (i + 1) % 5;
    E.push([0, 1 + i], [1 + i, 1 + j], [1 + i, 6 + i], [1 + j, 6 + i], [6 + i, 6 + j], [6 + i, 11]);
  }
  // 画面: x はそのまま、y は「上下（z）」と「手前（y）」から。depth は手前ほど大きい
  const P = V.map(([x, y, z]) => ({ x, y: -z * Math.cos(tilt) + y * Math.sin(tilt), depth: y * Math.cos(tilt) + z * Math.sin(tilt) }));
  return { P, E, V };
})();
function icosaPoints(c, variant) {
  // 辺の長さ（立体での長さ）を結合の長さにそろえる＝ベンゼンなどと同じ縮尺。
  // 頂点が B のものだけは、記号が重ならないように大きめにする
  const k = style.bondLength * (variant === 'B' ? 2.4 : 1);
  return ICOSA.P.map(q => ({ x: c.x + q.x * k, y: c.y + q.y * k, depth: q.depth }));
}
// B12Br12: 正二十面体の立体座標から「見やすい向き」で描いた形（すべての原子が重ならない）。結合 14.4 pt のときの pt 単位 [x, y, 奥行き z, 元素]
const B12BR12 = {
  A: [[17.78,-12.29,-27.31,'B'],[-0.6,19.34,-28.96,'B'],[-0.05,-34.55,-4.34,'B'],[-18.84,-12.32,-26.57,'B'],[-29.79,16.63,-7.01,'B'],[0.05,34.55,4.34,'B'],[29.45,16.69,-8.19,'B'],[29.79,-16.63,7.01,'B'],[18.84,12.32,26.57,'B'],[-29.45,-16.69,8.19,'B'],[39.18,31.56,57.31,'Br'],[56.12,-26.17,15.13,'Br'],[0.05,62.55,9.37,'Br'],[-56.12,26.17,-15.13,'Br'],[-39.18,-31.56,-57.31,'Br'],[-0.05,-62.55,-9.37,'Br'],[10.48,-45.54,62.45,'Br'],[-37.95,31.71,58.9,'Br'],[55.87,25.97,-17.68,'Br'],[37.95,-31.71,-58.9,'Br'],[-10.48,45.54,-62.45,'Br'],[-17.78,12.29,27.31,'B'],[0.6,-19.34,28.96,'B'],[-55.87,-25.97,17.68,'Br']],
  // g: 奥の灰色の線 / b: 手前の太線 / n: ふつうの線
  B: [[0,7,'n'],[6,18,'g'],[0,19,'g'],[1,20,'g'],[1,0,'g'],[0,2,'g'],[0,3,'g'],[1,3,'g'],[1,4,'g'],[21,5,'b'],[6,5,'n'],[7,6,'n'],[22,7,'b'],[0,6,'g'],[2,7,'n'],[4,5,'n'],[1,6,'g'],[21,22,'b'],[1,5,'n'],[7,8,'b'],[6,8,'n'],[5,8,'b'],[22,8,'b'],[21,8,'b'],[2,22,'n'],[9,22,'b'],[9,21,'b'],[4,21,'n'],[9,3,'n'],[2,3,'g'],[2,9,'n'],[9,4,'n'],[4,3,'g'],[8,10,'b'],[7,11,'b'],[5,12,'n'],[4,13,'n'],[3,14,'g'],[2,15,'n'],[21,17,'b'],[22,16,'b'],[9,23,'b']],
};
// 緑の B、青い Br、手前は太線、奥は灰色
// mono: すべて黒・すべて細い線（塗りなし）
function placeB12Br12(c, mono) {
  const f = style.bondLength / 14.4;
  const ids = B12BR12.A.map(([x, y, z, el]) => {
    const a = addAtom(c.x + x * f, c.y + y * f, el);
    a.z = z * f;
    if (!mono) a.color = el === 'B' ? '#339933' : '#0000ff';
    return a.id;
  });
  if (mono) {
    // 3D 回転用: Br を本物の立体の位置に置く（かごの中心から B を通る向き、B–Br はどれも B–B の 1.1 倍）
    const cage = ids.filter((id, i) => B12BR12.A[i][3] === 'B').map(atomById);
    const cx = cage.reduce((t, a) => t + a.x, 0) / 12, cy = cage.reduce((t, a) => t + a.y, 0) / 12, cz = cage.reduce((t, a) => t + a.z, 0) / 12;
    const e0 = B12BR12.B.find(([i, j]) => B12BR12.A[i][3] === 'B' && B12BR12.A[j][3] === 'B');
    const p = atomById(ids[e0[0]]), q = atomById(ids[e0[1]]);
    const len = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) * 1.1;
    for (const [i, j] of B12BR12.B) {
      const ei = B12BR12.A[i][3], ej = B12BR12.A[j][3];
      if (ei === ej) continue;
      const b = atomById(ids[ei === 'B' ? i : j]), r = atomById(ids[ei === 'B' ? j : i]);
      const dx = b.x - cx, dy = b.y - cy, dz = b.z - cz, d = Math.hypot(dx, dy, dz);
      r.x = b.x + dx / d * len; r.y = b.y + dy / d * len; r.z = b.z + dz / d * len;
    }
  }
  for (const [i, j, kind] of B12BR12.B) {
    const b = addBond(ids[i], ids[j], 1);
    if (mono) continue;
    if (kind === 'g') { b.color = '#999999'; b.depth = -1; }
    if (kind === 'b') { b.stereo = 'bold'; b.depth = 1; }
  }
  // かごを淡い緑で塗る: 20 枚の三角形の面をすべて塗るので、3D 回転で裏側が見えても塗られている
  if (!mono) {
    const bIdx = B12BR12.A.map((r, i) => i).filter(i => B12BR12.A[i][3] === 'B');
    const adj = new Set(B12BR12.B.map(([i, j]) => i + '-' + j).concat(B12BR12.B.map(([i, j]) => j + '-' + i)));
    const ad = (i, j) => adj.has(i + '-' + j);
    for (let p = 0; p < bIdx.length; p++) for (let q = p + 1; q < bIdx.length; q++) for (let r = q + 1; r < bIdx.length; r++) {
      const [i, j, k] = [bIdx[p], bIdx[q], bIdx[r]];
      if (ad(i, j) && ad(j, k) && ad(i, k)) mol.fills.unshift({ id: nextId++, atoms: [i, j, k].map(t => ids[t]), color: '#ddecdd', layer: 'back' });
    }
  }
}
// 亜鉛錯体（送ってもらった結晶構造 CpZnClO4.pdb を「見やすい向き」で変換）。座標は pt、中心が (0,0)
const ZN_CAGE = {"atoms":[{"id":1,"x":-5.9,"y":-24.24,"el":"Zn","z":18.23},{"id":2,"x":-47.75,"y":12.45,"el":"O","z":-19.37},{"id":3,"x":-33.01,"y":1.66,"el":"O","z":-39.46},{"id":4,"x":6.87,"y":42.1,"el":"O","z":31.89},{"id":5,"x":-20.06,"y":42.64,"el":"O","z":30.99},{"id":6,"x":28.34,"y":2.64,"el":"O","z":-34.7},{"id":7,"x":41.08,"y":14.18,"el":"O","z":-13.79},{"id":8,"x":-6.13,"y":-43.61,"el":"N","z":29.46},{"id":9,"x":-21.88,"y":-19.56,"el":"N","z":31.49},{"id":10,"x":13.81,"y":-23.05,"el":"N","z":25.61},{"id":11,"x":-9.43,"y":-36.81,"el":"N","z":1.45},{"id":12,"x":-5.89,"y":-5.92,"el":"N","z":7.61},{"id":13,"x":-17.71,"y":-43.08,"el":"C","z":38.84},{"id":14,"x":-20.04,"y":-28.61,"el":"C","z":43.52},{"id":15,"x":7.03,"y":-44.47,"el":"C","z":36.54},{"id":16,"x":17.96,"y":-37.23,"el":"C","z":28.44},{"id":17,"x":-7.62,"y":-54.4,"el":"C","z":19.1},{"id":18,"x":-15.98,"y":-49.09,"el":"C","z":7.38},{"id":19,"x":-36.22,"y":-20.19,"el":"C","z":26.58},{"id":20,"x":-38.79,"y":-11.41,"el":"C","z":14.43},{"id":21,"x":-39.42,"y":-17.08,"el":"C","z":1.54},{"id":22,"x":-41.9,"y":-9.16,"el":"C","z":-9.87},{"id":23,"x":-44.1,"y":4.58,"el":"C","z":-8.12},{"id":24,"x":-43.43,"y":10.49,"el":"C","z":4.58},{"id":25,"x":-40.77,"y":2.47,"el":"C","z":15.79},{"id":26,"x":-37.0,"y":19.95,"el":"C","z":-24.7},{"id":27,"x":-29.43,"y":14.37,"el":"C","z":-35.29},{"id":28,"x":-18.82,"y":21.85,"el":"C","z":-40.56},{"id":29,"x":-15.29,"y":34.52,"el":"C","z":-35.16},{"id":30,"x":-23.08,"y":40.14,"el":"C","z":-24.65},{"id":31,"x":-34.1,"y":32.68,"el":"C","z":-19.88},{"id":32,"x":-26.39,"y":-3.69,"el":"C","z":-51.03},{"id":33,"x":16.68,"y":-14.21,"el":"C","z":37.5},{"id":34,"x":13.25,"y":0.48,"el":"C","z":35.18},{"id":35,"x":3.18,"y":6.73,"el":"C","z":42.52},{"id":36,"x":0.59,"y":20.57,"el":"C","z":41.4},{"id":37,"x":8.59,"y":28.09,"el":"C","z":32.66},{"id":38,"x":18.5,"y":21.9,"el":"C","z":24.89},{"id":39,"x":20.88,"y":8.14,"el":"C","z":26.19},{"id":40,"x":0.53,"y":45.89,"el":"C","z":19.73},{"id":41,"x":-13.66,"y":45.76,"el":"C","z":19.2},{"id":42,"x":-19.84,"y":48.79,"el":"C","z":6.97},{"id":43,"x":-12.25,"y":51.61,"el":"C","z":-4.74},{"id":44,"x":1.95,"y":52.09,"el":"C","z":-3.82},{"id":45,"x":8.04,"y":49.46,"el":"C","z":8.74},{"id":46,"x":-34.33,"y":40.79,"el":"C","z":30.71},{"id":47,"x":1.7,"y":-40.83,"el":"C","z":-8.02},{"id":48,"x":8.49,"y":-28.9,"el":"C","z":-14.77},{"id":49,"x":21.86,"y":-25.9,"el":"C","z":-11.84},{"id":50,"x":28.4,"y":-15.16,"el":"C","z":-18.34},{"id":51,"x":21.49,"y":-7.71,"el":"C","z":-27.71},{"id":52,"x":8.19,"y":-10.39,"el":"C","z":-30.59},{"id":53,"x":1.69,"y":-21.04,"el":"C","z":-24.11},{"id":54,"x":24.42,"y":15.55,"el":"C","z":-30.64},{"id":55,"x":31.0,"y":21.6,"el":"C","z":-19.59},{"id":56,"x":26.84,"y":34.36,"el":"C","z":-15.51},{"id":57,"x":16.05,"y":41.15,"el":"C","z":-21.96},{"id":58,"x":9.82,"y":35.17,"el":"C","z":-33.25},{"id":59,"x":14.45,"y":22.51,"el":"C","z":-37.49},{"id":60,"x":47.75,"y":19.72,"el":"C","z":-2.3},{"id":61,"x":-2.33,"y":41.07,"el":"C","z":-40.51},{"id":62,"x":11.43,"y":54.4,"el":"C","z":-15.78},{"id":63,"x":-19.86,"y":53.58,"el":"C","z":-17.95},{"id":64,"x":-5.42,"y":4.0,"el":"C","z":1.81},{"id":65,"x":-4.73,"y":16.71,"el":"C","z":-5.52}],"bonds":[{"id":66,"a":1,"b":11,"order":1,"depth":1},{"id":67,"a":1,"b":12,"order":1,"depth":1},{"id":68,"a":1,"b":9,"order":1,"depth":1},{"id":69,"a":1,"b":10,"order":1,"depth":1},{"id":70,"a":1,"b":8,"order":1,"depth":1},{"id":71,"a":2,"b":26,"order":1,"depth":-1,"color":"#999999"},{"id":72,"a":2,"b":23,"order":1,"depth":-1,"color":"#999999"},{"id":73,"a":3,"b":27,"order":1,"depth":-1,"color":"#999999"},{"id":74,"a":3,"b":32,"order":1,"depth":-1,"color":"#999999"},{"id":75,"a":4,"b":40,"order":1,"depth":1},{"id":76,"a":4,"b":37,"order":1,"depth":1},{"id":77,"a":5,"b":41,"order":1,"depth":1},{"id":78,"a":5,"b":46,"order":1,"depth":1},{"id":79,"a":6,"b":51,"order":1,"depth":-1,"color":"#999999"},{"id":80,"a":6,"b":54,"order":1,"depth":-1,"color":"#999999"},{"id":81,"a":7,"b":55,"order":1,"depth":-1,"color":"#999999"},{"id":82,"a":7,"b":60,"order":1,"depth":-1,"color":"#999999"},{"id":83,"a":8,"b":17,"order":1,"depth":1},{"id":84,"a":8,"b":15,"order":1,"depth":1},{"id":85,"a":8,"b":13,"order":1,"depth":1},{"id":86,"a":9,"b":19,"order":1,"depth":1},{"id":87,"a":9,"b":14,"order":1,"depth":1},{"id":88,"a":10,"b":33,"order":1,"depth":1},{"id":89,"a":10,"b":16,"order":1,"depth":1},{"id":90,"a":11,"b":18,"order":1},{"id":91,"a":11,"b":47,"order":1},{"id":92,"a":12,"b":64,"order":3},{"id":93,"a":13,"b":14,"order":1,"depth":1},{"id":94,"a":15,"b":16,"order":1,"depth":1},{"id":95,"a":17,"b":18,"order":1,"depth":1},{"id":96,"a":19,"b":20,"order":1,"depth":1},{"id":97,"a":20,"b":21,"order":1,"depth":1},{"id":98,"a":20,"b":25,"order":2,"pos":1},{"id":99,"a":21,"b":22,"order":2,"pos":-1},{"id":100,"a":22,"b":23,"order":1,"depth":-1,"color":"#999999"},{"id":101,"a":23,"b":24,"order":2,"pos":-1},{"id":102,"a":24,"b":25,"order":1,"depth":1},{"id":103,"a":26,"b":27,"order":2,"pos":1},{"id":104,"a":26,"b":31,"order":1,"depth":-1,"color":"#999999"},{"id":105,"a":27,"b":28,"order":1,"depth":-1,"color":"#999999"},{"id":106,"a":28,"b":29,"order":2,"pos":1},{"id":107,"a":29,"b":61,"order":1,"depth":-1,"color":"#999999"},{"id":108,"a":29,"b":30,"order":1,"depth":-1,"color":"#999999"},{"id":109,"a":30,"b":63,"order":1,"depth":-1,"color":"#999999"},{"id":110,"a":30,"b":31,"order":2,"pos":1},{"id":111,"a":33,"b":34,"order":1,"depth":1},{"id":112,"a":34,"b":35,"order":2,"pos":-1},{"id":113,"a":34,"b":39,"order":1,"depth":1},{"id":114,"a":35,"b":36,"order":1,"depth":1},{"id":115,"a":36,"b":37,"order":2,"pos":-1},{"id":116,"a":37,"b":38,"order":1,"depth":1},{"id":117,"a":38,"b":39,"order":2,"pos":-1},{"id":118,"a":40,"b":45,"order":1,"depth":1},{"id":119,"a":40,"b":41,"order":2,"pos":-1},{"id":120,"a":41,"b":42,"order":1,"depth":1},{"id":121,"a":42,"b":43,"order":2,"pos":-1},{"id":122,"a":43,"b":63,"order":1,"depth":-1,"color":"#999999"},{"id":123,"a":43,"b":44,"order":1},{"id":124,"a":44,"b":62,"order":1,"depth":-1,"color":"#999999"},{"id":125,"a":44,"b":45,"order":2,"pos":-1},{"id":126,"a":47,"b":48,"order":1,"depth":-1,"color":"#999999"},{"id":127,"a":48,"b":53,"order":1,"depth":-1,"color":"#999999"},{"id":128,"a":48,"b":49,"order":2,"pos":1},{"id":129,"a":49,"b":50,"order":1,"depth":-1,"color":"#999999"},{"id":130,"a":50,"b":51,"order":2,"pos":1},{"id":131,"a":51,"b":52,"order":1,"depth":-1,"color":"#999999"},{"id":132,"a":52,"b":53,"order":2,"pos":1},{"id":133,"a":54,"b":59,"order":2,"pos":-1},{"id":134,"a":54,"b":55,"order":1,"depth":-1,"color":"#999999"},{"id":135,"a":55,"b":56,"order":2,"pos":1},{"id":136,"a":56,"b":57,"order":1,"depth":-1,"color":"#999999"},{"id":137,"a":57,"b":58,"order":2,"pos":1},{"id":138,"a":57,"b":62,"order":1,"depth":-1,"color":"#999999"},{"id":139,"a":58,"b":61,"order":1,"depth":-1,"color":"#999999"},{"id":140,"a":58,"b":59,"order":1,"depth":-1,"color":"#999999"},{"id":141,"a":64,"b":65,"order":1}],"fills":[{"id":218,"atoms":[35,34,39,38,37,36],"color":"#1f5fbf","layer":"back"},{"id":220,"atoms":[40,41,42,43,44,45],"color":"#e47373","layer":"back"},{"id":219,"atoms":[25,24,23,22,21,20],"color":"#1f5fbf","layer":"back"},{"id":221,"atoms":[49,48,53,52,51,50],"color":"#1f5fbf","layer":"back"},{"id":217,"atoms":[55,56,57,58,59,54],"color":"#e47373","layer":"back"},{"id":222,"atoms":[26,27,28,29,30,31],"color":"#e47373","layer":"back"}]};
const BALL_BLUE = '#4a7fe0';
const CUTE_COLORS = { 'cute-green': '#2a9d3c', 'cute-orange': '#f7941d', 'cute-purple': '#a3359f', 'cute-blue': '#2f6fd6' };
// variant: 'plain'（頂点なし）/ 'B'（頂点が B）/ 'dot'（頂点が黒丸）。線はすべて黒の同じ太さ
function placeIcosahedron(c, variant) {
  if (variant === 'zncage') return placeUserTemplate({ mol: ZN_CAGE }, c, true);
  if (variant === 'BBr' || variant === 'BBr-mono') return placeB12Br12(c, variant === 'BBr-mono');
  const pts = icosaPoints(c, variant);
  const kz = style.bondLength * (variant === 'B' ? 2.4 : 1);
  const ids = pts.map(q => {
    const a = addAtom(q.x, q.y, variant === 'B' ? 'B' : 'C');
    a.z = q.depth * kz;   // 立体モデル用の奥行き
    if (variant === 'dot') { a.dot = true; a.depth = q.depth; a.color = BALL_BLUE; }
    if (variant === 'dot-solid') { a.dot = 'solid'; a.depth = q.depth; a.color = BALL_BLUE; }
    if (variant.startsWith('cute')) { a.dot = 'flat'; a.depth = q.depth; a.color = CUTE_COLORS[variant]; }
    return a.id;
  });
  for (const [i, j] of ICOSA.E) {
    const b = addBond(ids[i], ids[j], 1);
    if (variant.startsWith('cute')) b.color = '#5a5a5a';
  }
  if (variant.startsWith('cute')) {
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    mol.texts.push({ id: nextId++, x: Math.max(...xs) + style.bondLength * 0.35, y: Math.min(...ys) + style.fontSize * 0.1, size: style.fontSize, runs: [{ t: '2\u2212', v: 'n' }] });
  }
  if (variant === 'dot' || variant === 'dot-solid') {
    // 右上に電荷（2−）。テキストツールでクリックすると書き換えられる
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const r = style.bondLength * 0.2;
    mol.texts.push({ id: nextId++, corner: true, x: Math.max(...xs) + r + style.fontSize * 0.6, y: Math.min(...ys) - r + style.fontSize * 0.3, runs: [{ t: '2\u2212', v: 'n' }] });
  }
}

// =========================================================
// 環テンプレート
// =========================================================

// 環の頂点の位置を計算する。hit はクリックした原子/結合（なければ空白）
function ringVertices(size, hit, p) {
  const L = style.bondLength;
  const R = L / (2 * Math.sin(Math.PI / size));      // 外接円の半径
  const apothem = L / (2 * Math.tan(Math.PI / size)); // 中心から辺までの距離
  const step = (2 * Math.PI) / size;
  const around = (c, start, s) =>
    Array.from({ length: size }, (_, i) => ({
      x: c.x + Math.cos(start + s * i) * R,
      y: c.y + Math.sin(start + s * i) * R,
    }));

  if (hit && hit.type === 'bond') {
    // 結合を共有して縮環する（原子の少ない側に置く）
    const bond = bondById(hit.id);
    const A = atomById(bond.a), B = atomById(bond.b);
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    const len = dist(A, B) || 1;
    const nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
    let side = 0;
    for (const a of mol.atoms) {
      if (a.id === A.id || a.id === B.id) continue;
      const s = (a.x - mx) * nx + (a.y - my) * ny;
      if (dist(a, { x: mx, y: my }) < L * 3) side += Math.sign(s);
    }
    // マウスがある側を優先（原子の数が同じとき）
    let dir = side > 0 ? -1 : side < 0 ? 1 : 0;
    if (dir === 0) dir = ((p.x - mx) * nx + (p.y - my) * ny) >= 0 ? 1 : -1;
    const c = { x: mx + nx * apothem * dir, y: my + ny * apothem * dir };
    const startA = angleOf(c, A);
    const s = Math.cos(startA + step) * R + c.x - B.x;
    const s2 = Math.sin(startA + step) * R + c.y - B.y;
    const sign = Math.hypot(s, s2) < L * 0.1 ? 1 : -1;
    return { verts: around(c, startA, sign * step), shared: [A.id, B.id] };
  }

  if (hit && hit.type === 'atom') {
    // 原子に環をつなげる（スピロ）。既存の結合から離れる向きへ
    const A = atomById(hit.id);
    const d = bondsOf(A.id).length ? autoDirection(A, 1) : deg(-90);
    const c = { x: A.x + Math.cos(d) * R, y: A.y + Math.sin(d) * R };
    return { verts: around(c, d + Math.PI, step), shared: [A.id] };
  }

  // 空白: クリックした位置を中心に置く（頂点が上）
  // 4員環・8員環は辺が水平になるように半歩回す（正方形・八角形）
  return { verts: around(p, deg(-90) + (size % 4 === 0 ? step / 2 : 0), step), shared: [] };
}

function placeRing(size, aromatic, hit, p) {
  const { verts } = ringVertices(size, hit, p);
  const merge = style.bondLength * 0.3;
  // 既存の原子と重なる頂点は、その原子を使う
  const ids = verts.map(v => {
    let best = null, bestD = merge;
    for (const a of mol.atoms) {
      const d = dist(a, v);
      if (d < bestD) { bestD = d; best = a; }
    }
    return (best || addAtom(v.x, v.y, 'C')).id;
  });
  const ringBonds = [];
  for (let i = 0; i < size; i++) {
    const a = ids[i], b = ids[(i + 1) % size];
    ringBonds.push(findBond(a, b) || addBond(a, b, 1));
  }
  if (aromatic) setAlternatingDoubleBonds(ringBonds);
}

// ベンゼン環の二重結合を交互に入れる。既存の二重結合と矛盾しない並びを選ぶ
function setAlternatingDoubleBonds(ringBonds) {
  const freeValence = id => {
    const atom = atomById(id);
    return (VALENCE[atom.el] ?? 4) - bondsOf(id).reduce((s, b) => s + b.order, 0);
  };
  let bestOffset = 0, bestScore = -Infinity;
  for (const offset of [0, 1]) {
    let score = 0;
    ringBonds.forEach((b, i) => {
      if ((i + offset) % 2 !== 0) return;
      if (b.order >= 2) score += 2;                                   // すでに二重結合
      else if (freeValence(b.a) >= 1 && freeValence(b.b) >= 1) score += 1;
      else score -= 5;                                                // 原子価オーバー
    });
    if (score > bestScore) { bestScore = score; bestOffset = offset; }
  }
  ringBonds.forEach((b, i) => {
    if ((i + bestOffset) % 2 === 0 && b.order === 1 && freeValence(b.a) >= 1 && freeValence(b.b) >= 1) {
      b.order = 2;
    }
  });
}

// =========================================================
// 当たり判定
// =========================================================
// ---------------------------------------------------------
// 塗りつぶしと装飾（影・光彩・つや）
// ---------------------------------------------------------
const EFFECTS = ['none', 'shadow', 'glow', 'shine'];
function fillColor() {
  return tool.color.toLowerCase() === '#000000' ? '#cfd6e4' : tool.color;
}
// 装飾は 'shadow+glow+shine' のように + でつないで、いくつでも重ねられる
function fxHas(obj, name) { return (obj.effect || '').split('+').includes(name); }
function effectAttrs(obj) {
  const sh = fxHas(obj, 'shadow'), gl = fxHas(obj, 'glow');
  if (sh && gl) return { filter: 'url(#fx-both)' };
  if (sh) return { filter: 'url(#fx-shadow)' };
  if (gl) return { filter: 'url(#fx-glow)' };
  return {};
}
// つや: 左上から白く光るグラデーション。中心 (cx, cy)、大きさ r の図形に重ねる
function shineFill(key, cx, cy, r) {
  const gid = 'fx-shine-' + key;
  const defs = svg.querySelector('defs');
  const rg = el('radialGradient', { id: gid, gradientUnits: 'userSpaceOnUse', cx: cx - r * 0.3, cy: cy - r * 0.35, r }, defs);
  el('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': 0.9 }, rg);
  el('stop', { offset: '0.45', 'stop-color': '#fff', 'stop-opacity': 0.25 }, rg);
  el('stop', { offset: '1', 'stop-color': '#fff', 'stop-opacity': 0 }, rg);
  return `url(#${gid})`;
}
// 影と光彩のフィルター。ぼかしの大きさは結合の長さに合わせる
function drawEffectDefs() {
  const defs = el('defs', {}, svg);
  const L = style.bondLength;
  const sh = el('filter', { id: 'fx-shadow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
  el('feDropShadow', { dx: L * 0.12, dy: L * 0.16, stdDeviation: L * 0.12, 'flood-color': '#000', 'flood-opacity': 0.4 }, sh);
  const gl = el('filter', { id: 'fx-glow', x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: L * 0.3, result: 'b1' }, gl);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: L * 0.1, result: 'b2' }, gl);
  const m = el('feMerge', {}, gl);
  el('feMergeNode', { in: 'b1' }, m);
  el('feMergeNode', { in: 'b1' }, m);
  el('feMergeNode', { in: 'b2' }, m);
  el('feMergeNode', { in: 'SourceGraphic' }, m);
  // 影と光彩を両方
  const bo = el('filter', { id: 'fx-both', x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: L * 0.3, result: 'b1' }, bo);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: L * 0.1, result: 'b2' }, bo);
  const m2 = el('feMerge', { result: 'g' }, bo);
  for (const n of ['b1', 'b1', 'b2', 'SourceGraphic']) el('feMergeNode', { in: n }, m2);
  el('feDropShadow', { in: 'g', dx: L * 0.12, dy: L * 0.16, stdDeviation: L * 0.12, 'flood-color': '#000', 'flood-opacity': 0.4 }, bo);
}
// 環の塗りつぶしを描く
function drawFill(g, f) {
  const pts = f.atoms.map(atomById);
  const col = validColor(f.color) ? f.color : '#cfd6e4';
  const points = pts.map(a => `${a.x},${a.y}`).join(' ');
  // 三角形の面（正二十面体の塗り）は、となりの面との間に白いすき間が見えないよう同じ色の細い縁を付ける
  const seam = pts.length === 3 ? { stroke: col, 'stroke-width': 0.6, 'stroke-linejoin': 'round' } : {};
  el('polygon', { class: 'ring-fill', points, fill: col, ...seam, ...effectAttrs(f) }, g);
  if (fxHas(f, 'shine')) {
    const xs = pts.map(a => a.x), ys = pts.map(a => a.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.75;
    el('polygon', { class: 'ring-fill', points, fill: shineFill('f' + f.id, cx, cy, r) }, g);
  }
}

function hitTest(p) {
  // 環ツールでは辺を優先: 辺の両端付近以外なら、辺の近く（12px以内）で辺を選ぶ
  if (tool.kind === 'ring') {
    let bestBond = null, bestBD = hu(12);
    for (const b of mol.bonds) {
      const A = atomById(b.a), B = atomById(b.b);
      const len2 = (B.x - A.x) ** 2 + (B.y - A.y) ** 2 || 1;
      const t = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / len2;
      if (t < 0.2 || t > 0.8) continue;
      const d = distToSegment(p, A, B);
      if (d < bestBD) { bestBD = d; bestBond = { type: 'bond', id: b.id }; }
    }
    if (bestBond) return bestBond;
  }
  for (const [id, b] of textBoxes) {
    const m = hu(3);
    if (p.x >= b.x - m && p.x <= b.x + b.width + m && p.y >= b.y - m && p.y <= b.y + b.height + m) {
      return { type: 'text', id };
    }
  }
  let best = null, bestD = hu(10);
  // 指で触るとき: 結合の真ん中あたり（両端から 25% 以上内側）を触ったら、原子より結合を優先
  // （指の当たり判定は広いので、そのままだと短い結合はほとんど原子に取られてしまう）
  if (window.lastPointerTouch) {
    let tb = null, tbD = hu(6);
    for (const b of mol.bonds) {
      const A = atomById(b.a), B = atomById(b.b);
      const len2 = (B.x - A.x) ** 2 + (B.y - A.y) ** 2 || 1;
      const t = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / len2;
      if (t < 0.25 || t > 0.75) continue;
      const d = distToSegment(p, A, B);
      if (d < tbD) { tbD = d; tb = { type: 'bond', id: b.id }; }
    }
    if (tb) return tb;
  }
  for (const a of mol.atoms) {
    const d = dist(a, p);
    if (d < bestD) { bestD = d; best = { type: 'atom', id: a.id }; }
  }
  if (best) return best;
  bestD = hu(6);
  for (const b of mol.bonds) {
    const d = distToSegment(p, atomById(b.a), atomById(b.b));
    if (d < bestD) { bestD = d; best = { type: 'bond', id: b.id }; }
  }
  if (best) return best;
  bestD = hu(7);
  for (const ar of mol.arrows) {
    const d = distToSegment(p, ar.p1, ar.p2);
    if (d < bestD) { bestD = d; best = { type: 'arrow', id: ar.id }; }
  }
  if (best) return best;
  bestD = hu(7);
  for (const br of mol.brackets) {
    const sd = bracketSides(br);
    const d = Math.min(distToSegment(p, ...sd.left), distToSegment(p, ...sd.right));
    if (d < bestD) { bestD = d; best = { type: 'bracket', id: br.id }; }
  }
  if (best) return best;
  // 丸: 前面のものを優先
  const shapes = [...mol.shapes].sort((a, b) => (a.layer === 'front' ? 0 : 1) - (b.layer === 'front' ? 0 : 1));
  for (const sh of shapes) {
    if (dist(p, sh.c) <= sh.r + hu(3)) return { type: 'shape', id: sh.id };
  }
  // 環の塗りつぶし: 前面・後から塗ったものを優先
  const fills = [...mol.fills].reverse().sort((a, b) => (a.layer === 'front' ? 0 : 1) - (b.layer === 'front' ? 0 : 1));
  for (const f of fills) {
    if (pointInPolygon(p, f.atoms.map(atomById))) return { type: 'fill', id: f.id };
  }
  return best;
}

function atomNear(p, excludeId) {
  let best = null, bestD = u(10);
  for (const a of mol.atoms) {
    if (a.id === excludeId) continue;
    const d = dist(a, p);
    if (d < bestD) { bestD = d; best = a; }
  }
  return best;
}

function svgPoint(evt) {
  const r = svg.getBoundingClientRect();
  return { x: (evt.clientX - r.left - view.ox) / scale(), y: (evt.clientY - r.top - view.oy) / scale() };
}

// =========================================================
// 描画
// =========================================================
function el(name, attrs = {}, parent) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

// 原子記号を表示するか（炭素は基本的に省略）
function isLabeled(atom) {
  return atom.el !== 'C' || bondsOf(atom.id).length === 0;
}

// 結合の端を、原子記号にかぶらないように縮める量
function labelGap(atom) {
  return isLabeled(atom) ? style.fontSize * 0.36 + style.marginWidth : 0;
}

function line(g, p, q, width) {
  el('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, 'stroke-width': width }, g);
}

// 二重結合の内側の線をどちら側に置くか: +1 / -1 / 0(中央)
function doubleBondSide(bond) {
  // 手動で位置を決めた二重結合はそれに従う
  if (bond.pos === 1 || bond.pos === -1 || bond.pos === 0) return bond.pos;
  const A = atomById(bond.a), B = atomById(bond.b);
  const dx = B.x - A.x, dy = B.y - A.y;
  let left = 0, right = 0;
  for (const [end, other] of [[A, B], [B, A]]) {
    for (const nb of bondsOf(end.id)) {
      if (nb.id === bond.id) continue;
      const n = atomById(otherEnd(nb, end.id));
      if (n.id === other.id) continue;
      const cross = dx * (n.y - A.y) - dy * (n.x - A.x);
      if (cross > 1e-6) left++; else if (cross < -1e-6) right++;
    }
  }
  if (left === right) return 0;
  return left > right ? 1 : -1;
}

// 二重結合の内側の線の位置を 片側 → 反対側 → 中央 → … と切り替える
function cycleDoubleBondPos(bond) {
  const cur = doubleBondSide(bond);
  const order = [1, -1, 0];
  bond.pos = order[(order.indexOf(cur) + 1) % 3];
}

const validColor = c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
const colorAttrs = obj => (obj && validColor(obj.color) ? { style: `color:${obj.color}` } : {});

// 頂点の玉（光が左上から当たったような立体的な丸）。色は原子の色、なければ淡い赤
// 色を白と混ぜて淡くする（t=0 そのまま、t=1 白）
function tint(hex, t) {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return '#' + v.map(c => Math.round(c + (255 - c) * t).toString(16).padStart(2, '0')).join('');
}
function drawBall(g, a) {
  if (a.dot === 'flat') {
    // かわいい版: 平らな丸。手前ほど濃く、奥ほど淡く
    const base = validColor(a.color) ? a.color : '#2a9d3c';
    const d = a.depth || 0;
    const t = d > 0.3 ? 0 : d < -0.3 ? 0.72 : 0.38;
    el('circle', { class: 'atom-ball', cx: a.x, cy: a.y, r: style.bondLength * 0.17, fill: tint(base, t), stroke: 'none' }, g);
    return;
  }
  const col = validColor(a.color) ? a.color : '#ee8f8f';
  const r = style.bondLength * 0.2;
  if (a.dot === 'solid') {
    // 普通の塗りつぶしの玉（つやなし）
    el('circle', { class: 'atom-ball', cx: a.x, cy: a.y, r, fill: col, stroke: 'none' }, g);
    return;
  }
  el('circle', { class: 'atom-ball', cx: a.x, cy: a.y, r, fill: ballFill(col), stroke: col, 'stroke-width': style.lineWidth * 0.8 }, g);
}
// 玉の立体的な塗り（放射グラデーション）を用意して、その参照を返す
function ballFill(col) {
  const id = 'ball-' + col.slice(1).toLowerCase();
  const defs = svg.querySelector('defs');
  if (defs && !defs.querySelector('#' + id)) {
    const rg = el('radialGradient', { id, cx: '0.35', cy: '0.32', r: '0.75' }, defs);
    el('stop', { offset: '0', 'stop-color': '#ffffff' }, rg);
    el('stop', { offset: '0.45', 'stop-color': col }, rg);
    el('stop', { offset: '1', 'stop-color': col }, rg);
  }
  return `url(#${id})`;
}

function drawBondHalo(g, bond) {
  const A = atomById(bond.a), B = atomById(bond.b);
  const len = dist(A, B) || 1;
  const ux = (B.x - A.x) / len, uy = (B.y - A.y) / len;
  const cut = Math.max(labelGap(A), len * 0.18), cutB = Math.max(labelGap(B), len * 0.18);
  const w = (bond.stereo === 'bold' ? style.boldWidth : style.lineWidth) + style.marginWidth * 1.5;
  el('line', { class: 'bond-halo', x1: A.x + ux * cut, y1: A.y + uy * cut, x2: B.x - ux * cutB, y2: B.y - uy * cutB, stroke: '#000', 'stroke-width': w, 'stroke-linecap': 'butt' }, g);
}

function drawBond(g, bond) {
  if (validColor(bond.color)) g = el('g', colorAttrs(bond), g);
  const A = atomById(bond.a), B = atomById(bond.b);
  const len = dist(A, B) || 1;
  const ux = (B.x - A.x) / len, uy = (B.y - A.y) / len;   // 結合方向
  const nx = -uy, ny = ux;                                 // 法線方向
  const gA = labelGap(A), gB = labelGap(B);
  const p = { x: A.x + ux * gA, y: A.y + uy * gA };
  const q = { x: B.x - ux * gB, y: B.y - uy * gB };
  const w = style.lineWidth * (bond.thin ? 0.5 : 1);   // thin: 奥の細い線
  const sp = style.bondLength * style.bondSpacing;
  const off = (pt, k) => ({ x: pt.x + nx * k, y: pt.y + ny * k });

  if (bond.order === 1 && bond.stereo) {
    // 立体結合。細い側（始点）が bond.a
    const W = style.boldWidth * 0.75;          // くさびの広い側の半幅（全幅 = 太線幅×1.5）
    const pts = arr => arr.map(v => `${v.x},${v.y}`).join(' ');
    const blen = dist(p, q);
    if (bond.stereo === 'bold') {
      line(g, p, q, style.boldWidth);
    } else if (bond.stereo === 'wedge' || bond.stereo === 'hollow') {
      el('polygon', {
        points: pts([off(p, w * 0.3), off(p, -w * 0.3), off(q, -W), off(q, W)]),
        class: bond.stereo === 'wedge' ? 'wedge' : 'wedge hollow',
        'stroke-width': bond.stereo === 'hollow' ? w : 0.1,
      }, g);
    } else if (bond.stereo === 'hashwedge' || bond.stereo === 'hash') {
      const n = Math.max(2, Math.round(blen / style.hashSpacing));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const c = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        const half = bond.stereo === 'hash' ? W * 0.75 : Math.max(w, W * t);
        line(g, off(c, half), off(c, -half), w);
      }
    }
  } else if (bond.order === 1) {
    line(g, p, q, w);
  } else if (bond.order === 2) {
    const side = doubleBondSide(bond);
    if (side === 0) {
      line(g, off(p, sp / 2), off(q, sp / 2), w);
      line(g, off(p, -sp / 2), off(q, -sp / 2), w);
    } else {
      line(g, p, q, w);
      // 内側の線は少し短くする（環の中の二重結合の描き方）
      const shrink = len * 0.12;
      const p2 = isLabeled(A) ? p : { x: p.x + ux * shrink, y: p.y + uy * shrink };
      const q2 = isLabeled(B) ? q : { x: q.x - ux * shrink, y: q.y - uy * shrink };
      line(g, off(p2, sp * side), off(q2, sp * side), w);
    }
  } else if (bond.order === 3) {
    line(g, p, q, w);
    line(g, off(p, sp), off(q, sp), w);
    line(g, off(p, -sp), off(q, -sp), w);
  }
}

function drawAtomLabel(g, atom) {
  if (validColor(atom.color)) g = el('g', colorAttrs(atom), g);
  const h = implicitH(atom);
  const fs = style.fontSize;
  // 結合が主に右へ出ているなら H を左に書く（例: HO–）
  const nbrs = bondsOf(atom.id).map(b => atomById(otherEnd(b, atom.id)));
  const meanDx = nbrs.reduce((s, n) => s + (n.x - atom.x), 0);
  const hLeft = h > 0 && nbrs.length > 0 && meanDx > 1;

  const text = el('text', {
    class: 'atom-label',
    'font-size': fs,
    'font-family': docFont(),
    y: atom.y + fs * 0.35,
  }, g);
  if (atom.bold) text.setAttribute('font-weight', 'bold');
  if (atom.italic) text.setAttribute('font-style', 'italic');

  const addSpan = (str, sub) => {
    const s = el('tspan', sub ? { 'font-size': fs * 0.7, dy: fs * 0.25 } : {}, text);
    s.textContent = str;
    return s;
  };

  // 上付き・下付きを自分で付けたラベル（例: Pt の右上に II）は、そのとおりに描く
  if (atom.runs && atom.runsEl === atom.el) {
    let cur = 0;
    for (const r of atom.runs) {
      const target = SCRIPT_OFFSET[r.v] * fs;
      const attrs = { dy: target - cur };
      if (r.v !== 'n') attrs['font-size'] = fs * 0.7;
      el('tspan', attrs, text).textContent = r.t;
      cur = target;
    }
    const head = (atom.runs[0].t.match(/^[A-Z][a-z]?/) || [atom.runs[0].t.slice(0, 1)])[0];
    text.setAttribute('text-anchor', 'start');
    text.setAttribute('x', atom.x - fs * (head.length * 0.33));
    return text;
  }

  // 略号（OMe, CO2Me, Ph など）: 数字は下付き。結合が右に出ているときは MeO のように並びを反転
  const tokens = atom.el.match(/[A-Z][a-z]?\d*|[^A-Z]+/g) || [atom.el];
  const isNick = !/^[A-Z][a-z]?$/.test(atom.el);
  if (isNick) {
    const flip = nbrs.length > 0 && meanDx > 1 && tokens.length > 1;
    const seq = flip ? [...tokens].reverse() : tokens;
    let subOn = false;
    for (const tk of seq) {
      for (const part of tk.split(/(\d+)/)) {
        if (!part) continue;
        const isNum = /^\d+$/.test(part);
        const sp = addSpan(part, isNum);
        if (!isNum && subOn) sp.setAttribute('dy', -fs * 0.25);
        subOn = isNum;
      }
    }
    const head = (tokens[0].match(/^[A-Z][a-z]?/) || [tokens[0]])[0];
    text.setAttribute('text-anchor', flip ? 'end' : 'start');
    text.setAttribute('x', flip ? atom.x + fs * (head.length * 0.33) + (tokens[0].length - head.length) * fs * 0.4 : atom.x - fs * (head.length * 0.33));
    return text;
  }

  // 元素記号の中心が原子の位置に来るように並べる
  if (hLeft) {
    addSpan('H');
    if (h > 1) addSpan(String(h), true);
    const elSpan = addSpan(atom.el);
    if (h > 1) elSpan.setAttribute('dy', -fs * 0.25);
    text.setAttribute('text-anchor', 'end');
    // 元素記号の幅の半分だけ右にずらす
    text.setAttribute('x', atom.x + fs * (atom.el.length * 0.33));
  } else {
    addSpan(atom.el);
    if (h > 0) {
      addSpan('H');
      if (h > 1) addSpan(String(h), true);
    }
    text.setAttribute('text-anchor', 'start');
    // 略号（OMe など）は最初の元素記号の中心を原子の位置に合わせる
    const head = (atom.el.match(/^[A-Z][a-z]?/) || [atom.el])[0];
    text.setAttribute('x', atom.x - fs * (head.length * 0.33));
  }
  return text;
}

// 電荷の記号を描く。記号のある原子は右上、炭素（記号なし）は結合のない方向に置く
function drawCharge(g, atom, labelEl) {
  if (validColor(atom.color)) g = el('g', colorAttrs(atom), g);
  const str = chargeLabel(atom.charge);
  if (!str) return;
  const fs = style.fontSize;
  let x, y;
  if (labelEl) {
    let bb;
    try { bb = labelEl.getBBox(); } catch (e) { bb = null; }
    // 元素記号（と水素）の右上
    x = bb ? bb.x + bb.width + fs * 0.05 : atom.x + fs * 0.5;
    y = atom.y - fs * 0.3;
    // H が左に書かれている場合（例: HO）は元素記号の右上
    if (bb && labelEl.getAttribute('text-anchor') === 'end') x = bb.x + bb.width + fs * 0.05;
  } else {
    const angles = bondsOf(atom.id).map(b => angleOf(atom, atomById(otherEnd(b, atom.id))));
    const candidates = [-45, -135, 45, 135, -90, 0, 180, 90].map(deg);
    const gapTo = c => angles.length
      ? Math.min(...angles.map(a => { const d = Math.abs(((c - a) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI); return d; }))
      : Math.PI;
    let best = candidates[0], bestG = -1;
    for (const c of candidates) { const gp = gapTo(c); if (gp > bestG + 0.01) { bestG = gp; best = c; } }
    const r = fs * 0.6;
    x = atom.x + Math.cos(best) * r - fs * 0.25 * str.length;
    y = atom.y + Math.sin(best) * r + fs * 0.3;
  }
  const t = el('text', {
    class: 'atom-label charge', x, y, 'font-size': fs * 0.85, 'font-family': docFont(),
  }, g);
  t.textContent = str;
}

// 矢印を描く。kind: reaction（→）/ equilibrium（⇌）/ retro（⇒）
function drawArrow(g, ar, cls) {
  const { p1, p2 } = ar;
  const len = dist(p1, p2) || 1;
  const ux = (p2.x - p1.x) / len, uy = (p2.y - p1.y) / len;
  const nx = -uy, ny = ux;
  // 太さ: ar.w 倍（線は w 倍、矢じりは少し控えめに大きくする）
  const fw = ar.w || 1, fh = Math.pow(fw, 0.7);
  const w = style.lineWidth * fw;
  const L = style.arrowHeadLength * fh, W = style.arrowHeadHalfWidth * fh, C = L * style.arrowHeadCenter;
  const at = (base, along, side) => ({ x: base.x + ux * along + nx * side, y: base.y + uy * along + ny * side });
  const pt = q => `${q.x} ${q.y}`;
  const grp = el('g', { class: cls || 'arrow', ...colorAttrs(ar) }, g);
  const line = (a, b) => el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, 'stroke-width': w }, grp);

  if (ar.kind === 'equil-full') {
    // 2 本の完全な矢印（上は右向き、下は左向き）
    const gap = Math.max(style.arrowGap * 2.4, W * 1.9);
    const full = (a, b) => {
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, vx = (b.x - a.x) / d, vy = (b.y - a.y) / d;
      const q = (along, side) => ({ x: b.x + vx * along - vy * side, y: b.y + vy * along + vx * side });
      line(a, q(-C, 0));
      el('path', { d: `M ${pt(b)} L ${pt(q(-L, W))} L ${pt(q(-C, 0))} L ${pt(q(-L, -W))} Z`, 'stroke-width': w / 2 }, grp);
    };
    full(at(p1, 0, -gap), at(p2, 0, -gap));
    full(at(p2, 0, gap), at(p1, 0, gap));
    return;
  }
  if (ar.kind === 'equilibrium') {
    const gap = style.arrowGap * Math.max(1, fw * 0.8);
    // 上の線: 右向き、頭は外側（上）だけの半矢じり
    const a1 = at(p1, 0, -gap), b1 = at(p2, 0, -gap);
    line(a1, at(b1, -C * 0.5, 0));
    el('path', { d: `M ${pt(b1)} L ${pt(at(b1, -L, -W * 1.6))} L ${pt(at(b1, -C, 0))} Z`, 'stroke-width': w / 2 }, grp);
    // 下の線: 左向き、頭は外側（下）だけ
    const a2 = at(p2, 0, gap), b2 = at(p1, 0, gap);
    line(a2, at(b2, C * 0.5, 0));
    el('path', { d: `M ${pt(b2)} L ${pt(at(b2, L, W * 1.6))} L ${pt(at(b2, C, 0))} Z`, 'stroke-width': w / 2 }, grp);
    return;
  }
  if (ar.kind === 'retro') {
    const gap = style.arrowGap * 1.2;
    const back = gap * 2.2;   // 2本線は頭の手前で止める
    line(at(p1, 0, -gap), at(p2, -back, -gap));
    line(at(p1, 0, gap), at(p2, -back, gap));
    el('path', {
      d: `M ${pt(at(p2, -back * 1.9, -gap * 2.6))} L ${pt(p2)} L ${pt(at(p2, -back * 1.9, gap * 2.6))}`,
      'stroke-width': w, class: 'open', 'stroke-linejoin': 'miter',
    }, grp);
    return;
  }
  // 通常の反応矢印
  line(p1, at(p2, -C, 0));
  el('path', { d: `M ${pt(p2)} L ${pt(at(p2, -L, W))} L ${pt(at(p2, -C, 0))} L ${pt(at(p2, -L, -W))} Z`, 'stroke-width': w / 2 }, grp);
}

// テキストを描く。runs: [{ t: 文字列, v: 'n' | 'sup' | 'sub' }]、'\n' で改行
const SCRIPT_OFFSET = { n: 0, sup: -0.38, sub: 0.25 };
function drawText(g, t) {
  const fs = t.size || style.fontSize;
  const grp = el('g', { class: 'text-obj', ...colorAttrs(t) }, g);
  if (t.corner) {
    // イオン全体の電荷を示すかぎ括弧（┐）を文字の左に描く
    const xr = t.x - fs * 0.15, yt = t.y - fs * 0.75;
    el('path', { class: 'charge-corner', d: `M${xr - fs * 0.9} ${yt}H${xr}V${yt + fs * 1.1}`, fill: 'none', stroke: 'currentColor', 'stroke-width': style.lineWidth * 1.4 }, grp);
  }
  const lines = [[]];
  for (const r of t.runs) {
    const parts = r.t.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ t: part, v: r.v, b: r.b, i: r.i, c: r.c });
    });
  }
  lines.forEach((runs, i) => {
    const text = el('text', {
      class: 'free-text', x: t.x, y: t.y + i * fs * 1.2,
      'font-size': fs, 'font-family': textFont(t),
    }, grp);
    let cur = 0;
    for (const r of runs) {
      const target = SCRIPT_OFFSET[r.v] * fs;
      const attrs = { dy: target - cur };
      if (r.v !== 'n') attrs['font-size'] = fs * 0.7;
      if (r.b) attrs['font-weight'] = 'bold';
      if (r.i) attrs['font-style'] = 'italic';
      if (r.c) attrs.fill = r.c;
      el('tspan', attrs, text).textContent = r.t;
      cur = target;
    }
    if (!runs.length) text.textContent = '\u200b';
  });
  return grp;
}

// ポリマーの角括弧 [ ] を描く
function drawBracket(g, br, cls) {
  const { x0, x1, y0, y1 } = bracketSides(br);
  const tick = Math.min(style.bondLength * 0.2, (x1 - x0) * 0.25);   // 括弧の角の長さ
  const w = style.lineWidth;
  const grp = el('g', { class: cls || 'bracket', ...colorAttrs(br) }, g);
  el('path', { d: `M ${x0 + tick} ${y0} L ${x0} ${y0} L ${x0} ${y1} L ${x0 + tick} ${y1}`, 'stroke-width': w }, grp);
  el('path', { d: `M ${x1 - tick} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x1 - tick} ${y1}`, 'stroke-width': w }, grp);
  return grp;
}

function render() {
  pruneFills();
  svg.replaceChildren();
  drawEffectDefs();
  const root = el('g', { transform: `translate(${view.ox} ${view.oy}) scale(${scale()})` }, svg);

  // 選択とホバーの強調（下に敷く）
  const under = el('g', {}, root);
  for (const key of selection) {
    if (key[0] === 'a') {
      const a = atomById(+key.slice(1));
      if (a) el('circle', { class: 'selected-atom', cx: a.x, cy: a.y, r: u(9) }, under);
    } else if (key[0] === 'e') {
      // 丸の選択枠は丸を描いた後に描く
    } else if (key[0] === 'k') {
      const br = bracketById(+key.slice(1));
      if (br) {
        const sd = bracketSides(br);
        for (const side of [sd.left, sd.right]) el('line', { class: 'selected-bond', x1: side[0].x, y1: side[0].y, x2: side[1].x, y2: side[1].y, 'stroke-width': 10 }, under);
      }
    } else if (key[0] === 't') {
      // テキストの選択枠はテキストを描いた後に textBoxes から描く（下で処理）
    } else if (key[0] === 'w') {
      const ar = arrowById(+key.slice(1));
      if (ar) el('line', { class: 'selected-bond', x1: ar.p1.x, y1: ar.p1.y, x2: ar.p2.x, y2: ar.p2.y, 'stroke-width': 10 }, under);
    } else {
      const b = bondById(+key.slice(1));
      if (b) {
        const A = atomById(b.a), B = atomById(b.b);
        el('line', { class: 'selected-bond', x1: A.x, y1: A.y, x2: B.x, y2: B.y, 'stroke-width': 10 }, under);
      }
    }
  }
  // 選択範囲の枠と回転ハンドル
  rotateHandle = null;
  selBox = null;
  scaleHandle = null;
  // 選択範囲の外形（丸は半径、テキストは文字の範囲まで含める）
  const ext = selectedPoints().map(q => ({ x: q.x, y: q.y }));
  for (const key of selection) {
    if (key[0] === 'e') {
      const sh = shapeById(+key.slice(1));
      if (sh) ext.push({ x: sh.c.x - sh.r, y: sh.c.y - sh.r }, { x: sh.c.x + sh.r, y: sh.c.y + sh.r });
    } else if (key[0] === 't') {
      const b = textBoxes.get(+key.slice(1));
      if (b) ext.push({ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height });
    }
  }
  if (tool.kind === 'select' && ext.length >= 2 && !editing && (!drag || drag.mode === 'rotate' || drag.mode === 'scale')) {
    const pad = u(8);
    const x0 = Math.min(...ext.map(a => a.x)) - pad, x1 = Math.max(...ext.map(a => a.x)) + pad;
    const y0 = Math.min(...ext.map(a => a.y)) - pad, y1 = Math.max(...ext.map(a => a.y)) + pad;
    el('rect', { class: 'sel-box', x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, under);
    const hx = (x0 + x1) / 2, hy = y0 - u(26);
    el('line', { class: 'sel-box', x1: hx, y1: y0, x2: hx, y2: hy + u(8) }, root);
    const h = el('g', { class: 'rotate-handle' }, root);
    el('circle', { cx: hx, cy: hy, r: u(8) }, h);
    el('text', { x: hx, y: hy + u(4), 'text-anchor': 'middle', 'font-size': u(12), class: 'rotate-arrow' }, h).textContent = '↻';
    rotateHandle = { x: hx, y: hy };
    selBox = { x0, y0, x1, y1 };
    // 右下の角: 拡大縮小ハンドル
    el('rect', { class: 'scale-handle', x: x1 - u(5), y: y1 - u(5), width: u(10), height: u(10) }, root);
    scaleHandle = { x: x1, y: y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }

  if (drag && drag.mode === 'move' && drag.didMove) {
    // 重なった原子を青い丸で知らせる（離すとくっつく）
    for (const [, t] of mergeTargets()) el('circle', { class: 'merge-target', cx: t.x, cy: t.y, r: u(9) }, root);
  }
  if (hover && !drag) {
    if (hover.type === 'atom') {
      const a = atomById(hover.id);
      if (a) el('circle', { class: 'hover-atom', cx: a.x, cy: a.y, r: u(8) }, under);
    } else if (hover.type === 'bracket') {
      const br = bracketById(hover.id);
      if (br) {
        const sd = bracketSides(br);
        for (const side of [sd.left, sd.right]) el('line', { class: 'hover-bond', x1: side[0].x, y1: side[0].y, x2: side[1].x, y2: side[1].y, 'stroke-width': 8 }, under);
      }
    } else if (hover.type === 'arrow') {
      const ar = arrowById(hover.id);
      if (ar) el('line', { class: 'hover-bond', x1: ar.p1.x, y1: ar.p1.y, x2: ar.p2.x, y2: ar.p2.y, 'stroke-width': 8 }, under);
    } else {
      const b = bondById(hover.id);
      if (b) {
        const A = atomById(b.a), B = atomById(b.b);
        el('line', {
          class: tool.kind === 'ring' ? 'hover-bond strong' : 'hover-bond',
          x1: A.x, y1: A.y, x2: B.x, y2: B.y, 'stroke-width': tool.kind === 'ring' ? 10 : 8,
        }, under);
      }
    }
  }

  // 丸（背面）
  const drawShape = (g, sh) => {
    const col = validColor(sh.color) ? sh.color : '#000';
    if (sh.ball) return el('circle', { class: 'shape', cx: sh.c.x, cy: sh.c.y, r: sh.r, fill: ballFill(col), stroke: col, 'stroke-width': style.lineWidth * 0.8 }, g);
    return el('circle', sh.filled === false
      ? { class: 'shape', cx: sh.c.x, cy: sh.c.y, r: sh.r, fill: 'none', stroke: col, 'stroke-width': style.lineWidth, style: `stroke:${col}` }
      : { class: 'shape', cx: sh.c.x, cy: sh.c.y, r: sh.r, fill: col, ...effectAttrs(sh) }, g)
      && (fxHas(sh, 'shine') ? el('circle', { class: 'shape', cx: sh.c.x, cy: sh.c.y, r: sh.r, fill: shineFill('e' + sh.id, sh.c.x, sh.c.y, sh.r * 1.5), 'pointer-events': 'none' }, g) : true);
  };
  const backG = el('g', {}, root);
  for (const f of mol.fills) if (f.layer !== 'front') drawFill(backG, f);
  for (const sh of mol.shapes) if (sh.layer !== 'front') drawShape(backG, sh);

  // 結合
  // 奥にある頂点の玉は結合より先に描く
  // 手前の結合の白い縁は、奥の線と奥の玉だけを切り抜くマスクにする（塗りつぶしを白く欠けさせない）
  const hasFront = mol.bonds.some(b => b.depth > 0);
  let haloMask = null;
  if (hasFront) {
    const mdefs = el('defs', {}, root);
    haloMask = el('mask', { id: 'halo-mask', maskUnits: 'userSpaceOnUse', x: -1e5, y: -1e5, width: 2e5, height: 2e5 }, mdefs);
    el('rect', { x: -1e5, y: -1e5, width: 2e5, height: 2e5, fill: '#fff' }, haloMask);
  }
  const backDepthG = el('g', hasFront ? { mask: 'url(#halo-mask)' } : {}, root);
  const backBallsG = el('g', {}, backDepthG);
  for (const a of mol.atoms) if (a.dot && !isLabeled(a) && a.depth < 0) drawBall(backBallsG, a);
  const backBondsG = el('g', { class: 'bond' }, backDepthG);
  const bondsG = el('g', { class: 'bond' }, root);
  // 奥の結合（depth<0）を先に、手前の結合（depth>0）を最後に描く。
  // 手前の結合の下には白い縁を敷いて、交差する奥の線だけを途切れさせる
  for (const b of mol.bonds) if (b.depth < 0) drawBond(backBondsG, b);
  if (haloMask) for (const b of mol.bonds) if (b.depth > 0) drawBondHalo(haloMask, b);
  for (const b of mol.bonds) if (!b.depth) drawBond(bondsG, b);
  for (const b of mol.bonds) if (b.depth > 0) drawBond(bondsG, b);

  // 原子記号
  const atomsG = el('g', {}, root);
  for (const a of mol.atoms) {
    if (a.dot && !isLabeled(a) && !(a.depth < 0)) drawBall(atomsG, a);
    const label = isLabeled(a) ? drawAtomLabel(atomsG, a) : null;
    if (a.charge) drawCharge(atomsG, a, label);
  }
  // 選んだ玉（頂点の丸）は手前に青い輪を出して、選ばれていることがわかるようにする
  for (const key of selection) {
    if (key[0] !== 'a') continue;
    const a = atomById(+key.slice(1));
    if (a && a.dot && !isLabeled(a)) el('circle', { class: 'ball-sel', cx: a.x, cy: a.y, r: style.bondLength * 0.2 + u(3) }, atomsG);
  }

  // テキスト
  textBoxes = new Map();
  const textsG = el('g', {}, root);
  for (const t of mol.texts) {
    if (editing && editing.id === t.id) continue;
    const grp = drawText(textsG, t);
    try { textBoxes.set(t.id, grp.getBBox()); } catch (e) { /* 非表示時 */ }
  }

  // 括弧
  const bracketsG = el('g', {}, root);
  for (const br of mol.brackets) drawBracket(bracketsG, br);
  if (drag && drag.bracketPreview) drawBracket(root, drag.bracketPreview, 'bracket bracket-preview');

  // 矢印
  const arrowsG = el('g', {}, root);
  for (const ar of mol.arrows) drawArrow(arrowsG, ar);
  if (drag && drag.arrowPreview) drawArrow(root, drag.arrowPreview, 'arrow arrow-preview');

  // 丸（前面）
  const frontG = el('g', {}, root);
  for (const f of mol.fills) if (f.layer === 'front') drawFill(frontG, f);
  for (const sh of mol.shapes) if (sh.layer === 'front') drawShape(frontG, sh);
  // 塗りつぶしの選択・ホバー
  for (const f of mol.fills) {
    const sel = selection.has('f' + f.id);
    const hov = hover && hover.type === 'fill' && hover.id === f.id && !drag;
    if (sel || hov) el('polygon', { class: 'shape-sel', points: f.atoms.map(atomById).map(a => `${a.x},${a.y}`).join(' '), opacity: sel ? 1 : 0.5 }, root);
  }
  // 塗りつぶしツールのプレビュー
  if (tool.kind === 'fill' && pointer && !drag) {
    const ring = ringAt(pointer);
    if (ring) el('polygon', { class: 'fill-preview', points: ring.map(atomById).map(a => `${a.x},${a.y}`).join(' '), fill: fillColor(), opacity: 0.4 }, root);
  }
  if (tool.kind === 'icosa' && tool.variant === 'zncage' && pointer && !drag) {
    const pos = new Map(ZN_CAGE.atoms.map(a => [a.id, a]));
    for (const b of ZN_CAGE.bonds) { const a1 = pos.get(b.a), a2 = pos.get(b.b); el('line', { class: 'preview', x1: pointer.x + a1.x, y1: pointer.y + a1.y, x2: pointer.x + a2.x, y2: pointer.y + a2.y }, root); }
  } else if (tool.kind === 'icosa' && pointer && !drag) {
    const br = tool.variant === 'BBr' || tool.variant === 'BBr-mono', f = style.bondLength / 14.4;
    const pts = br ? B12BR12.A.map(([x, y]) => ({ x: pointer.x + x * f, y: pointer.y + y * f })) : icosaPoints(pointer, tool.variant);
    for (const [i, j] of (br ? B12BR12.B : ICOSA.E)) el('line', { class: 'preview', x1: pts[i].x, y1: pts[i].y, x2: pts[j].x, y2: pts[j].y }, root);
  }
  if (tool.kind === 'usertpl' && pointer && !drag) {
    const t = userTemplates()[tool.idx];
    if (t) {
      const pos = new Map(t.mol.atoms.map(a => [a.id, a]));
      for (const b of t.mol.bonds) { const a1 = pos.get(b.a), a2 = pos.get(b.b); if (a1 && a2) el('line', { class: 'preview', x1: pointer.x + a1.x, y1: pointer.y + a1.y, x2: pointer.x + a2.x, y2: pointer.y + a2.y }, root); }
    }
  }
  if (drag && drag.chainPreview) {
    const cp = drag.chainPreview;
    el('polyline', { class: 'preview', points: [cp.from, ...cp.pts].map(q => `${q.x},${q.y}`).join(' '), fill: 'none' }, root);
    const t = el('text', { class: 'angle-label', x: cp.at.x + u(12), y: cp.at.y - u(8), 'font-size': u(13) }, root);
    t.textContent = `${cp.pts.length}`;
  }
  if (drag && drag.shapePreview) {
    el('circle', { class: 'preview', cx: drag.shapePreview.c.x, cy: drag.shapePreview.c.y, r: drag.shapePreview.r, fill: 'none' }, root);
  }
  // 丸の選択・ホバー
  for (const sh of mol.shapes) {
    const sel = selection.has('e' + sh.id);
    const hov = hover && hover.type === 'shape' && hover.id === sh.id && !drag;
    if (sel || hov) el('circle', { class: 'shape-sel', cx: sh.c.x, cy: sh.c.y, r: sh.r + u(3), opacity: sel ? 1 : 0.5 }, root);
  }

  // テキストの選択・ホバーの枠
  for (const [id, b] of textBoxes) {
    const sel = selection.has('t' + id);
    const hov = hover && hover.type === 'text' && hover.id === id && !drag;
    if (sel || hov) {
      el('rect', {
        class: sel ? 'text-sel' : 'text-hover',
        x: b.x - u(2), y: b.y - u(2), width: b.width + u(4), height: b.height + u(4),
      }, under);
    }
  }

  // 環ツールのプレビュー（薄い点線の環）
  if (tool.kind === 'ring' && pointer && !drag) {
    const { verts } = ringVertices(tool.size, hover, pointer);
    el('polygon', { class: 'preview', points: verts.map(v => `${v.x},${v.y}`).join(' '), fill: 'none' }, root);
  }

  // ドラッグ中のプレビュー
  if (drag && drag.preview) {
    const { from, to } = drag.preview;
    el('line', { class: 'preview', x1: from.x, y1: from.y, x2: to.x, y2: to.y }, root);
  }
  if (drag && drag.mode === 'scale' && drag.factor !== undefined) {
    const t = el('text', { class: 'angle-label', x: drag.last.x + u(14), y: drag.last.y + u(18), 'font-size': u(12) }, root);
    t.textContent = `${Math.round(drag.factor * 100)}%`;
  }
  if (drag && drag.mode === 'rotate' && drag.angleDeg !== undefined) {
    const t = el('text', { class: 'angle-label', x: drag.last.x + u(14), y: drag.last.y - u(10), 'font-size': u(12) }, root);
    t.textContent = `${Math.round(drag.angleDeg)}°`;
  }
  if (drag && drag.rubber) {
    const r = drag.rubber;
    el('rect', {
      class: 'rubber',
      x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1),
      width: Math.abs(r.x1 - r.x0), height: Math.abs(r.y1 - r.y0),
    }, root);
  }

  document.getElementById('count').textContent =
    `原子 ${mol.atoms.length}　結合 ${mol.bonds.length}` + (mol.arrows.length ? `　矢印 ${mol.arrows.length}` : '') + (mol.texts.length ? `　テキスト ${mol.texts.length}` : '');
  updateFormulaBox();
  updateBondPanel();
  updateArrowPanel();
  updateRotatePanel();
  updateGrid();
  {
    const fsel = document.getElementById('font-family');
    if (fsel && document.activeElement !== fsel && !editing) {
      const ts = [...selection].filter(k => k[0] === 't').map(k => textById(+k.slice(1))).filter(Boolean);
      fsel.value = (ts.length === 1 && ts[0].font) || mol.font || 'Arial';
    }
  }
  document.getElementById('undo').disabled = !undoStack.length;
  document.getElementById('redo').disabled = !redoStack.length;
}

// =========================================================
// マウス操作
// =========================================================
// ---- 指での操作（タッチ画面のみ）: 2 本指でピンチ拡大・移動、ダブルタップで分子全体を選択 ----
const touches = new Map();   // 画面に触れている指 pointerId → 位置
let gesture = null;          // 2 本指操作中の情報
let lastTap = null;          // ダブルタップ判定用

function touchCenter() {
  const r = svg.getBoundingClientRect();
  const [a, b] = [...touches.values()];
  return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
}
function startGesture() {
  // 1 本目の指で描きかけていたものは取り消す
  if (drag) { if (drag.didMove) restore(drag.before); drag = null; }
  hover = null;
  const c = touchCenter();
  gesture = { c0: c, zoom: view.zoom, ox: view.ox, oy: view.oy };
  render();
}
function moveGesture() {
  const g = gesture, c = touchCenter();
  const z = Math.min(8, Math.max(0.25, g.zoom * c.d / g.c0.d));
  // 指の間にあったものが指についてくるように拡大・移動
  const mx = (g.c0.x - g.ox) / (g.zoom * PX_PER_PT), my = (g.c0.y - g.oy) / (g.zoom * PX_PER_PT);
  view.zoom = z;
  view.ox = c.x - mx * z * PX_PER_PT;
  view.oy = c.y - my * z * PX_PER_PT;
  document.getElementById('zoom-label').textContent = `${Math.round(z * 100)}%`;
  render();
}
function endTouch(evt) {
  if (evt.pointerType !== 'touch') return false;
  touches.delete(evt.pointerId);
  if (gesture) { if (!touches.size) gesture = null; return true; }
  return false;
}
svg.addEventListener('pointercancel', evt => {
  if (endTouch(evt)) return;
  if (drag) { if (drag.didMove) restore(drag.before); drag = null; render(); }
});

svg.addEventListener('pointerdown', evt => {
  if (evt.pointerType === 'touch') {
    touches.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
    if (touches.size === 2) { startGesture(); return; }
    if (gesture || touches.size > 2) return;
  }
  if (evt.button !== 0) return;
  if (editing) { finishTextEdit(); return; }   // 入力中に外をクリック → 確定
  svg.setPointerCapture(evt.pointerId);
  const p = svgPoint(evt);
  const hit = hitTest(p);
  drag = { start: p, hit, moved: false, before: snapshot() };

  if (tool.kind === 'select' && scaleHandle && dist(p, scaleHandle) <= hu(10)) {
    drag.mode = 'scale';
    drag.center = { x: scaleHandle.cx, y: scaleHandle.cy };
    drag.startD = dist(drag.center, p) || 1;
    drag.orig = selectedPoints().map(q => ({ q, x: q.x, y: q.y }));
    drag.radii = [...selection].filter(k => k[0] === 'e').map(k => shapeById(+k.slice(1))).filter(Boolean).map(sh => ({ sh, r: sh.r }));
    drag.textSizes = [...selection].filter(k => k[0] === 't').map(k => textById(+k.slice(1))).filter(Boolean).map(t => ({ t, s: t.size || style.fontSize }));
    drag.last = p;
    render();
    return;
  }

  if (tool.kind === 'select' && rotateHandle && dist(p, rotateHandle) <= hu(10)) {
    const pts = selectedPoints();
    drag.mode = 'rotate';
    drag.center = {
      x: pts.reduce((s, a) => s + a.x, 0) / pts.length,
      y: pts.reduce((s, a) => s + a.y, 0) / pts.length,
    };
    drag.startAngle = angleOf(drag.center, p);
    drag.orig = pts.map(q => ({ q, x: q.x, y: q.y }));
    drag.last = p;
    render();
    return;
  }

  if (tool.kind === 'rot3d') {
    // 3D 回転: 選んでいる分子（なければ触った分子、それもなければ全部）を奥行きのある回転で回す
    // 選んでいるものがあればそれだけを回す。なければ、触った（いちばん近い）分子だけを一時的に選んで回す
    drag.tempSel = !selectedAtomIds().size;
    if (drag.tempSel) {
      let near = null, nd = style.bondLength * 0.9;
      for (const a of mol.atoms) { const d = dist(a, p); if (d < nd) { nd = d; near = a; } }
      if (hit && (hit.type === 'atom' || hit.type === 'bond')) selectConnectedAt(p);
      else if (near) selectConnectedAt({ x: near.x, y: near.y });
      else { showToast('回したい分子の上でドラッグしてください（先に「選択」で選んだ部分だけを回すこともできます）'); drag = null; render(); return; }
    }
    const atoms = [...selectedAtomIds()].map(atomById).filter(Boolean);
    if (atoms.length) {
      drag.mode = 'rot3d';
      const n = atoms.length;
      drag.center = { x: atoms.reduce((t, a) => t + a.x, 0) / n, y: atoms.reduce((t, a) => t + a.y, 0) / n, z: atoms.reduce((t, a) => t + (a.z || 0), 0) / n };
      drag.orig = atoms.map(a => ({ a, x: a.x, y: a.y, z: a.z || 0 }));
      drag.startPx = { x: evt.clientX, y: evt.clientY };
    }
    render();
    return;
  }

  if (tool.kind === 'select') {
    if (hit) {
      const key = { atom: 'a', bond: 'b', arrow: 'w', text: 't', bracket: 'k', shape: 'e', fill: 'f' }[hit.type] + hit.id;
      if (evt.shiftKey) {
        selection.has(key) ? selection.delete(key) : selection.add(key);
      } else if (!selection.has(key)) {
        selection = new Set([key]);
      }
      drag.mode = 'move';
      drag.last = p;
    } else {
      if (!evt.shiftKey) selection.clear();
      drag.mode = 'rubber';
      drag.rubber = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    }
  } else if (tool.kind === 'arrow') {
    drag.mode = 'arrow';
  } else if (tool.kind === 'bracket') {
    drag.mode = 'bracket';
  } else if (tool.kind === 'shape') {
    drag.mode = 'shape';
  } else if (tool.kind === 'chain') {
    drag.mode = 'chain';
    drag.fromAtom = hit && hit.type === 'atom' ? atomById(hit.id) : null;
  } else if (tool.kind === 'bond') {
    drag.mode = 'bond';
    drag.fromAtom = hit && hit.type === 'atom' ? atomById(hit.id) : null;
  }
  render();
});

svg.addEventListener('pointermove', evt => {
  if (evt.pointerType === 'touch' && touches.has(evt.pointerId)) {
    touches.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
    if (gesture) { if (touches.size >= 2) moveGesture(); return; }
  }
  const p = svgPoint(evt);
  if (!drag) {
    const h = hitTest(p);
    pointer = p;
    if (tool.kind === 'ring' || tool.kind === 'fill' || tool.kind === 'icosa' || tool.kind === 'usertpl' || JSON.stringify(h) !== JSON.stringify(hover)) { hover = h; render(); }
    return;
  }
  if (dist(p, drag.start) > u(4)) drag.moved = true;

  if (drag.mode === 'scale') {
    let f = Math.max(0.1, dist(drag.center, p) / drag.startD);
    // Shiftを押していなければ5%刻み
    if (!evt.shiftKey) f = Math.max(0.05, Math.round(f * 20) / 20);
    for (const o of drag.orig) {
      o.q.x = drag.center.x + (o.x - drag.center.x) * f;
      o.q.y = drag.center.y + (o.y - drag.center.y) * f;
    }
    for (const o of drag.radii || []) o.sh.r = o.r * f;
    for (const o of drag.textSizes || []) o.t.size = Math.round(o.s * f * 10) / 10;
    drag.factor = f;
    drag.last = p;
    drag.didMove = f !== 1;
    render();
    return;
  }

  if (drag.mode === 'rot3d') {
    // 横に動かすと縦軸のまわり、縦に動かすと横軸のまわりに回る（1px ≈ 0.5°）。Shift で 15° 刻み
    let ay = (evt.clientX - drag.startPx.x) * Math.PI / 360;
    let ax = -(evt.clientY - drag.startPx.y) * Math.PI / 360;
    if (evt.shiftKey) { const st = Math.PI / 12; ay = Math.round(ay / st) * st; ax = Math.round(ax / st) * st; }
    const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax), c = drag.center;
    for (const o of drag.orig) {
      const x = o.x - c.x, y = o.y - c.y, z = o.z - c.z;
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      const y2 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
      o.a.x = c.x + x1; o.a.y = c.y + y2; o.a.z = c.z + z2;
    }
    drag.didMove = ax !== 0 || ay !== 0;
    drag.angle3d = [Math.round(ay * 180 / Math.PI), Math.round(ax * 180 / Math.PI)];
    render();
    return;
  }

  if (drag.mode === 'rotate') {
    let a = angleOf(drag.center, p) - drag.startAngle;
    // Shiftを押していなければ15°刻み
    if (!evt.shiftKey) a = snapAngle(a);
    const c = Math.cos(a), s = Math.sin(a);
    for (const o of drag.orig) {
      const dx = o.x - drag.center.x, dy = o.y - drag.center.y;
      o.q.x = drag.center.x + dx * c - dy * s;
      o.q.y = drag.center.y + dx * s + dy * c;
    }
    let d = ((a * 180) / Math.PI) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    drag.angleDeg = d;
    drag.last = p;
    drag.didMove = a !== 0;
    render();
    return;
  }

  if (drag.mode === 'move' && drag.moved) {
    const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
    drag.last = p;
    for (const q of selectedPoints()) { q.x += dx; q.y += dy; }
    drag.didMove = true;
    render();
  } else if (drag.mode === 'rubber') {
    drag.rubber.x1 = p.x; drag.rubber.y1 = p.y;
    render();
  } else if (drag.mode === 'chain' && drag.moved) {
    const from = drag.fromAtom || drag.start;
    drag.chainPreview = { from, pts: chainPoints(from, p, evt.shiftKey, drag.fromAtom), at: p };
    render();
  } else if (drag.mode === 'shape' && drag.moved) {
    drag.shapePreview = { c: drag.start, r: dist(drag.start, p) };
    render();
  } else if (drag.mode === 'bracket' && drag.moved) {
    drag.bracketPreview = { p1: drag.start, p2: p };
    render();
  } else if (drag.mode === 'arrow' && drag.moved) {
    drag.arrowPreview = { kind: tool.arrow, w: tool.arrowWidth, p1: drag.start, p2: arrowEndFromDrag(drag.start, p, evt.shiftKey) };
    render();
  } else if (drag.mode === 'bond' && drag.moved && (!drag.hit || drag.hit.type === 'atom')) {
    const from = drag.fromAtom || drag.start;
    drag.preview = { from, to: bondEndFromDrag(from, p) };
    render();
  }
});

svg.addEventListener('pointerup', evt => {
  if (endTouch(evt)) return;
  if (!drag) return;
  const p = svgPoint(evt);
  const d = drag;
  drag = null;

  // ダブルタップ（選択ツール）: ダブルクリックと同じ
  if (evt.pointerType === 'touch' && tool.kind === 'select' && !d.moved) {
    const now = Date.now();
    if (lastTap && now - lastTap.t < 400 && Math.hypot(evt.clientX - lastTap.x, evt.clientY - lastTap.y) < 30) {
      lastTap = null;
      if (selectConnectedAt(p)) return;
    } else lastTap = { t: now, x: evt.clientX, y: evt.clientY };
  }

  if (d.mode === 'move' && d.didMove) {
    const pairs = mergeTargets();
    for (const [a, t] of pairs) mergeAtoms(a, t);
    if (pairs.length) { pruneFills(); showToast('つなげました'); }
  }
  if (d.mode === 'rot3d' && d.tempSel) selection.clear();   // 一時的に選んだものは外す
  if (d.mode === 'move' || d.mode === 'rotate' || d.mode === 'scale' || d.mode === 'rot3d') {
    if (d.didMove) { undoStack.push(d.before); redoStack.length = 0; changed(); }
    else render();
    return;
  }

  if (d.mode === 'rubber') {
    const r = d.rubber;
    const x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1);
    const y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
    const inside = a => a.x >= x0 && a.x <= x1 && a.y >= y0 && a.y <= y1;
    for (const a of mol.atoms) if (inside(a)) selection.add('a' + a.id);
    for (const b of mol.bonds) {
      if (inside(atomById(b.a)) && inside(atomById(b.b))) selection.add('b' + b.id);
    }
    for (const ar of mol.arrows) if (inside(ar.p1) && inside(ar.p2)) selection.add('w' + ar.id);
    for (const t of mol.texts) if (inside(t)) selection.add('t' + t.id);
    for (const br of mol.brackets) if (inside(br.p1) && inside(br.p2)) selection.add('k' + br.id);
    for (const sh of mol.shapes) if (inside(sh.c)) selection.add('e' + sh.id);
    for (const f of mol.fills) if (f.atoms.every(id => inside(atomById(id)))) selection.add('f' + f.id);
    render();
    return;
  }

  if (tool.kind === 'erase') {
    if (d.hit) {
      commit();
      deleteHit(d.hit);
      hover = null;
      changed();
    }
    return;
  }

  if (tool.kind === 'symbol') {
    // 記号（+ Δ ‡ ℃ など）: クリックした位置が文字の中心になるように置く
    commit();
    const size = style.fontSize * 1.2;
    const t = { id: nextId++, x: p.x - size * 0.3 * (tool.sym === '℃' ? 1.6 : 1), y: p.y + size * 0.35, size, runs: [{ t: tool.sym, v: 'n', ...(tool.italic ? { i: true } : {}) }] };
    if (tool.font && tool.font !== 'Arial') t.font = tool.font;
    if (validColor(tool.color) && tool.color.toLowerCase() !== '#000000') t.color = tool.color;
    mol.texts.push(t);
    changed();
    return;
  }

  if (tool.kind === 'legend') {
    // 凡例: 玉と「= B」の説明文。玉の色は選んでいる色（黒なら淡い赤）
    commit();
    const col = tool.color.toLowerCase() === '#000000' ? '#ee8f8f' : tool.color;
    const r = style.bondLength * 0.3, size = style.fontSize;
    mol.shapes.push(tool.solid
      ? { id: nextId++, c: { x: p.x, y: p.y }, r, color: col, layer: 'front' }   // 塗りつぶしの丸
      : { id: nextId++, c: { x: p.x, y: p.y }, r, color: col, layer: 'front', ball: true });
    mol.texts.push({ id: nextId++, x: p.x + r + size * 0.3, y: p.y + size * 0.35, size, runs: [{ t: '= B', v: 'n' }] });
    changed();
    showToast('説明文は、テキストツールでクリックすると書き換えられます');
    return;
  }

  if (tool.kind === 'usertpl') {
    const t = userTemplates()[tool.idx];
    if (t) placeUserTemplate(t, p);
    return;
  }
  if (tool.kind === 'icosa') {
    commit();
    placeIcosahedron(p, tool.variant || 'plain');
    changed();
    return;
  }

  if (tool.kind === 'chain') {
    const from = d.fromAtom || d.start;
    let pts;
    if (d.moved) pts = chainPoints(from, p, evt.shiftKey, d.fromAtom);
    else {
      // クリックだけ: 原子からなら自動の向きに3本、空白なら右へ3本
      const th = d.fromAtom && bondsOf(d.fromAtom.id).length ? autoDirection(d.fromAtom, 1) : 0;
      const L = style.bondLength * Math.cos(deg(30));
      pts = chainPoints(from, { x: from.x + Math.cos(th) * L * 3, y: from.y + Math.sin(th) * L * 3 }, true, d.fromAtom);
    }
    commit();
    placeChain(from, d.fromAtom, pts);
    hover = hitTest(p);
    changed();
    return;
  }

  if (tool.kind === 'fill') {
    const ring = ringAt(p);
    if (!ring) return;
    commit();
    const old = mol.fills.find(f => ringKey(f.atoms) === ringKey(ring));
    if (old) {
      // 同じ色・同じ装飾でもう一度クリックすると塗りを消す
      if (old.color === fillColor() && (old.effect || 'none') === tool.effect) deleteFill(old.id);
      else { old.color = fillColor(); old.effect = tool.effect; }
    } else {
      mol.fills.push({ id: nextId++, atoms: ring, color: fillColor(), effect: tool.effect, layer: 'back' });
    }
    changed();
    return;
  }

  if (tool.kind === 'shape') {
    commit();
    const r = d.moved ? Math.max(u(3), dist(d.start, p)) : style.bondLength * 0.35;
    if (tool.ball) {
      // つやのある玉（黒を選んでいるときは淡い赤）
      const col = tool.color.toLowerCase() === '#000000' ? '#ee8f8f' : tool.color;
      mol.shapes.push({ id: nextId++, c: { x: d.start.x, y: d.start.y }, r, color: col, layer: 'front', ball: true });
    } else mol.shapes.push({ id: nextId++, c: { x: d.start.x, y: d.start.y }, r, color: tool.color, layer: 'back', effect: tool.effect });
    changed();
    return;
  }

  if (tool.kind === 'bracket') {
    commit();
    let p1 = d.start, p2 = p;
    if (!d.moved || Math.abs(p.x - d.start.x) < u(8) || Math.abs(p.y - d.start.y) < u(8)) {
      // クリックだけなら標準の大きさ（クリック位置を中心に）
      const hw = style.bondLength * 1.2, hh = style.bondLength * 0.9;
      p1 = { x: d.start.x - hw, y: d.start.y - hh };
      p2 = { x: d.start.x + hw, y: d.start.y + hh };
    }
    const br = { id: nextId++, p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y } };
    mol.brackets.push(br);
    // 右下に繰り返し数「n」を置く（テキストなので後から書き換え・移動できる）
    const sd = bracketSides(br);
    mol.texts.push({ id: nextId++, x: sd.x1 + style.fontSize * 0.15, y: sd.y1 + style.fontSize * 0.45, runs: [{ t: 'n', v: 'n' }] });
    changed();
    return;
  }

  if (tool.kind === 'text') {
    if (d.hit && d.hit.type === 'text') startTextEdit(textById(d.hit.id), false);
    else if (d.hit && d.hit.type === 'atom') startAtomLabelEdit(atomById(d.hit.id));
    else {
      const sz = tool.fontSize || style.fontSize;
      const t = { id: nextId++, x: p.x, y: p.y + sz * 0.35, runs: [] };
      if (sz !== style.fontSize) t.size = sz;
      startTextEdit(t, true);
    }
    return;
  }

  if (tool.kind === 'arrow') {
    commit();
    const end = d.moved
      ? arrowEndFromDrag(d.start, p, evt.shiftKey)
      : { x: d.start.x + style.arrowLength, y: d.start.y };
    addArrow(d.start, end, tool.arrow);
    changed();
    return;
  }

  if (tool.kind === 'ring') {
    commit();
    placeRing(tool.size, tool.aromatic, d.hit, p);
    hover = hitTest(p);
    changed();
    return;
  }

  if (tool.kind === 'charge') {
    if (d.hit && d.hit.type === 'atom') {
      commit();
      const a = atomById(d.hit.id);
      a.charge = Math.max(-4, Math.min(4, (a.charge || 0) + tool.delta));
      if (!a.charge) delete a.charge;
      changed();
    }
    return;
  }

  if (tool.kind === 'atom') {
    commit();
    if (d.hit && d.hit.type === 'atom') {
      atomById(d.hit.id).el = tool.el;
    } else if (!d.hit) {
      addAtom(p.x, p.y, tool.el);
    } else {
      undoStack.pop();
      return;
    }
    changed();
    return;
  }

  if (tool.kind === 'bond') {
    // 結合をクリック: 結合次数を変える
    if (d.hit && d.hit.type === 'bond' && !d.moved) {
      commit();
      const b = bondById(d.hit.id);
      if (tool.stereo) {
        // 立体結合ツール: 同じ種類ならくさびの向きを反転、違えばその種類に
        if (b.stereo === tool.stereo) { const t = b.a; b.a = b.b; b.b = t; }
        else { b.order = 1; b.stereo = tool.stereo; delete b.pos; delete b.cycleStart; }
        changed();
        return;
      }
      delete b.stereo;
      if (tool.order === 2 && b.order === 2) {
        cycleDoubleBondPos(b);                         // 二重結合ツール: 線の位置を 片側→反対側→中央 と切り替え
      } else if (tool.order === 1) {
        // 単結合ツール: 単結合 → 二重結合（自動の位置）→ 反対側 → 中央 → 単結合
        if (b.order === 1) { b.order = 2; delete b.pos; b.cycleStart = doubleBondSide(b); }
        else if (b.order === 2) {
          const start = b.cycleStart === undefined ? doubleBondSide(b) : b.cycleStart;
          const cur = doubleBondSide(b);
          const seq = start === 0 ? [0, 1, -1] : [start, -start, 0];
          const i = seq.indexOf(cur);
          if (i === seq.length - 1 || i < 0) { b.order = 1; delete b.cycleStart; }
          else b.pos = seq[i + 1];
        } else b.order = 1;                            // 三重結合 → 単結合
      } else {
        b.order = b.order === tool.order ? 1 : tool.order; // 三重結合ツール: 同じなら単結合に戻す
      }
      if (b.order !== 2) { delete b.pos; delete b.cycleStart; }
      changed();
      return;
    }
    if (d.hit && d.hit.type !== 'atom') { render(); return; }

    commit();
    let from = d.fromAtom;
    if (!from) from = addAtom(d.start.x, d.start.y, 'C');
    let to;
    if (d.moved) {
      const end = bondEndFromDrag(from, p);
      to = atomNear(end, from.id) || atomNear(p, from.id) || addAtom(end.x, end.y, 'C');
    } else {
      const a = autoDirection(from, tool.order);
      const end = { x: from.x + Math.cos(a) * style.bondLength, y: from.y + Math.sin(a) * style.bondLength };
      to = atomNear(end, from.id) || addAtom(end.x, end.y, 'C');
    }
    const nb = addBond(from.id, to.id, tool.order);
    if (tool.stereo && nb) { nb.a = from.id; nb.b = to.id; nb.order = 1; nb.stereo = tool.stereo; }
    else if (nb) delete nb.stereo;
    hover = { type: 'atom', id: to.id };
    changed();
  }
});

function bondEndFromDrag(from, p) {
  const snapTarget = atomNear(p, from.id);
  if (snapTarget) return { x: snapTarget.x, y: snapTarget.y };
  const a = snapAngle(angleOf(from, p));
  return { x: from.x + Math.cos(a) * style.bondLength, y: from.y + Math.sin(a) * style.bondLength };
}

// 矢印の終点: 15°刻みの向き（Shiftで自由）、長さはドラッグした距離
function arrowEndFromDrag(start, p, free) {
  const len = Math.max(style.arrowHeadLength * 1.5, dist(start, p));
  const a = free ? angleOf(start, p) : snapAngle(angleOf(start, p));
  return { x: start.x + Math.cos(a) * len, y: start.y + Math.sin(a) * len };
}

// 選択中のものを動かすための点（原子と矢印の両端）
function selectedPoints() {
  const pts = [...selectedAtomIds()].map(atomById).filter(Boolean);
  for (const key of selection) {
    if (key[0] === 'w') {
      const ar = arrowById(+key.slice(1));
      if (ar) pts.push(ar.p1, ar.p2);
    } else if (key[0] === 't') {
      const t = textById(+key.slice(1));
      if (t) pts.push(t);
    } else if (key[0] === 'k') {
      const br = bracketById(+key.slice(1));
      if (br) pts.push(br.p1, br.p2);
    } else if (key[0] === 'e') {
      const sh = shapeById(+key.slice(1));
      if (sh) pts.push(sh.c);
    }
  }
  return pts;
}

function selectedAtomIds() {
  const ids = new Set();
  for (const key of selection) {
    if (key[0] === 'a') ids.add(+key.slice(1));
    else if (key[0] === 'b') {
      const b = bondById(+key.slice(1));
      if (b) { ids.add(b.a); ids.add(b.b); }
    }
  }
  return ids;
}

// ダブルクリック: つながっている分子全体を選択（選択ツール時）
svg.addEventListener('dblclick', evt => {
  if (tool.kind !== 'select' || window.lastPointerTouch) return;   // 指のときは pointerup のダブルタップ判定で処理
  selectConnectedAt(svgPoint(evt));
});
function selectConnectedAt(p) {
  const hit = hitTest(p);
  if (!hit) return false;
  if (hit.type === 'arrow') { selection = new Set(['w' + hit.id]); render(); return true; }
  if (hit.type === 'bracket') { selection = new Set(['k' + hit.id]); render(); return true; }
  if (hit.type === 'shape') { selection = new Set(['e' + hit.id]); render(); return true; }
  if (hit.type === 'fill') { selection = new Set(['f' + hit.id]); render(); return true; }
  if (hit.type === 'text') { startTextEdit(textById(hit.id), false); return true; }
  const start = hit.type === 'atom' ? hit.id : bondById(hit.id).a;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const id = queue.shift();
    for (const b of bondsOf(id)) {
      const o = otherEnd(b, id);
      if (!seen.has(o)) { seen.add(o); queue.push(o); }
    }
  }
  selection = new Set([...seen].map(id => 'a' + id));
  for (const b of mol.bonds) if (seen.has(b.a)) selection.add('b' + b.id);
  render();
  return true;
}

svg.addEventListener('pointerleave', () => {
  pointer = null;
  if (!drag) { hover = null; render(); }
});

// =========================================================
// キーボード
// =========================================================
const ELEMENT_KEYS = { c: 'C', h: 'H', n: 'N', o: 'O', s: 'S', p: 'P', f: 'F', l: 'Cl', b: 'Br', i: 'I' };

document.addEventListener('keydown', evt => {
  if (editing || (evt.target && evt.target.isContentEditable)) return;   // テキスト入力中はショートカット無効
  const mod = evt.metaKey || evt.ctrlKey;
  if (mod && evt.key.toLowerCase() === 'z') {
    evt.preventDefault();
    evt.shiftKey ? redo() : undo();
    return;
  }
  if (mod && evt.key.toLowerCase() === 'y') { evt.preventDefault(); redo(); return; }
  if (mod && evt.shiftKey && evt.key.toLowerCase() === 'k') { evt.preventDefault(); cleanStructure(); return; }
  if (mod && !evt.shiftKey && evt.key.toLowerCase() === 'c') { if (copySelection(false)) evt.preventDefault(); return; }
  if (mod && !evt.shiftKey && evt.key.toLowerCase() === 'x') { if (copySelection(true)) evt.preventDefault(); return; }
  if (mod && !evt.shiftKey && evt.key.toLowerCase() === 'v') { pasteSoon(); return; }
  if (mod && !evt.shiftKey && evt.key.toLowerCase() === 'd') { evt.preventDefault(); if (copySelection(false, true)) pasteClip(clip); return; }
  if (mod && evt.key.toLowerCase() === 'a') {
    evt.preventDefault();
    selection = new Set([...mol.atoms.map(a => 'a' + a.id), ...mol.bonds.map(b => 'b' + b.id), ...mol.arrows.map(a => 'w' + a.id), ...mol.texts.map(t => 't' + t.id), ...mol.brackets.map(b => 'k' + b.id), ...mol.shapes.map(s => 'e' + s.id), ...mol.fills.map(f => 'f' + f.id)]);
    setTool({ kind: 'select' });
    return;
  }
  if (mod) return;

  if (evt.key === 'Delete' || evt.key === 'Backspace') {
    evt.preventDefault();
    if (selection.size) {
      commit();
      for (const key of selection) {
        if (key[0] === 'b') deleteBond(+key.slice(1));
        if (key[0] === 'w') deleteArrow(+key.slice(1));
        if (key[0] === 't') deleteText(+key.slice(1));
        if (key[0] === 'k') deleteBracket(+key.slice(1));
        if (key[0] === 'e') deleteShape(+key.slice(1));
        if (key[0] === 'f') deleteFill(+key.slice(1));
      }
      for (const key of selection) {
        if (key[0] === 'a') deleteAtom(+key.slice(1));
      }
      selection.clear();
      changed();
    } else if (hover) {
      commit();
      deleteHit(hover);
      hover = null;
      changed();
    }
    return;
  }
  if (evt.key === 'Escape') { selection.clear(); render(); return; }

  const k = evt.key.toLowerCase();

  // マウスを原子に重ねて + / - を押すと電荷を変える
  if (hover && hover.type === 'atom' && ['+', '=', '-'].includes(evt.key)) {
    commit();
    const a = atomById(hover.id);
    a.charge = Math.max(-4, Math.min(4, (a.charge || 0) + (evt.key === '-' ? -1 : 1)));
    if (!a.charge) delete a.charge;
    changed();
    return;
  }
  // マウスを原子に重ねてキーを押すと元素を変える
  if (hover && hover.type === 'atom' && ELEMENT_KEYS[k]) {
    commit();
    atomById(hover.id).el = ELEMENT_KEYS[k];
    changed();
    return;
  }
  // マウスを結合に重ねて 1/2/3 を押すと結合次数を変える
  if (hover && hover.type === 'bond' && ['1', '2', '3'].includes(k)) {
    commit();
    const hb = bondById(hover.id);
    if (+k === 2 && hb.order === 2) cycleDoubleBondPos(hb);
    else { hb.order = +k; delete hb.stereo; if (hb.order !== 2) delete hb.pos; }
    changed();
    return;
  }

  if (k === 't' && !(hover && hover.type === 'atom')) setTool({ kind: 'text' });
  else if (k === 'v') setTool({ kind: 'select' });
  else if (k === 'e') setTool({ kind: 'erase' });
  else if (k === '1' || k === '2' || k === '3') setTool({ kind: 'bond', order: +k, stereo: null });
});

// =========================================================
// ツールバー
// =========================================================
const HINTS = {
  symbol: 'クリックした位置に記号（+ Δ △ ν ‡ ℃ = > <）を置く。置いた記号は選択ツールで動かせます。',
  legend: '先に色を選んでからクリックすると、玉と「= B」の説明を置く。説明文はテキストツールで書き換え（= BH、= BBr など）。玉は選んで色ボタンで色を変更。',
  icosa: 'クリックした位置に正二十面体（12 頂点）を置く。頂点を B などに変えるには、原子に重ねて元素ボタンを押すか、テキストツールで原子をクリック。',
  chain: 'ドラッグした長さだけアルキル鎖を描く（右に出る数字が結合の数）。原子からドラッグするとつなげて伸ばす。Shiftで角度自由。クリックだけなら3本。',
  fill: '環の内側をクリックで塗りつぶし（先に色と装飾を選ぶ）。同じ色でもう一度クリックすると塗りを消す。',
  select: 'クリックで選択、ダブルクリックで分子全体を選択、ドラッグで移動（原子を別の原子に重ねて離すと、つながって結合ができる）。上の丸いハンドルで回転（15°刻み）、右下の四角いハンドルで拡大縮小（5%刻み）。Shiftで自由に。Deleteで削除。',
  rot3d: '3D 回転: 先に「選択」で選んだ部分だけが回る。何も選んでいなければ、ドラッグを始めた分子だけが回る（横に動かすと左右に、縦に動かすと前後に傾く）。Shift で 15° 刻み。',
  erase: '原子・結合・矢印・テキスト・括弧・丸をクリックで削除。',
  shape: '中心からドラッグして丸を描く（クリックで小さい丸）。色はツールバーの色で選択。選択して「前面へ」「背面へ」で構造式の前後を切り替え。',
  bracket: 'ドラッグで囲んだ範囲に [ ] を描く（クリックで標準の大きさ）。右下の n はテキストなので、テキストツールでクリックして書き換えられます。',
  charge: '原子をクリックで電荷を変更（＋ツールで +1、−ツールで −1 ずつ）。原子にマウスを重ねて + / − キーでも変更できます。',
  text: '原子（結合の端）をクリックすると原子記号を入力（OH, NH2, OMe など）。クリックした場所に文字を入力。入力中は上のボタンで 上付き・下付き を切り替え。Enterで改行、Escか外をクリックで確定。テキストをクリックで再編集。',
  arrow: 'ドラッグで矢印を描く（15°刻み、Shiftで自由）。クリックで標準の長さの横向きの矢印。',
  bond: 'クリックで結合を追加、ドラッグで向きを指定。結合をクリックすると 単結合→二重結合→線の位置を反対側→中央→単結合 と切り替え（三重結合は三重結合ツールで）。原子に重ねて N, O などのキーで元素を変更。',
  atom: '原子をクリックで元素を変更、空白をクリックで原子を置く。',
  ring: '空白をクリックで環を置く。辺に重ねて青くなったらクリックで縮環。原子をクリックでその原子から環をつなげる。',
};

function setTool(t) {
  tool = { ...tool, ...t };
  for (const btn of document.querySelectorAll('[data-tool]')) {
    const tt = btn.dataset.tool;
    const active =
      (tt === 'select' && tool.kind === 'select') ||
      (tt === 'erase' && tool.kind === 'erase') ||
      (tt === 'rot3d' && tool.kind === 'rot3d') ||
      (tt === 'arrow' && tool.kind === 'arrow' && btn.dataset.arrow === tool.arrow) ||
      (tt === 'text' && tool.kind === 'text') ||
      (tt === 'bracket' && tool.kind === 'bracket') ||
      (tt === 'shape' && tool.kind === 'shape' && !!tool.ball === (btn.dataset.ball === '1')) ||
      (tt === 'fill' && tool.kind === 'fill') ||
      (tt === 'chain' && tool.kind === 'chain') ||
      (tt === 'symbol' && tool.kind === 'symbol' && btn.dataset.sym === tool.sym) ||
      (tt === 'legend' && tool.kind === 'legend' && !!tool.solid === (btn.dataset.solid === '1')) ||
      (tt === 'usertpl' && tool.kind === 'usertpl') ||
      (tt === 'icosa' && tool.kind === 'icosa' && (btn.dataset.variant || 'plain') === (tool.variant || 'plain')) ||
      (tt === 'charge' && tool.kind === 'charge' && +btn.dataset.delta === tool.delta) ||
      (tt.startsWith('bond') && tool.kind === 'bond' && +tt.slice(4) === tool.order &&
        (btn.dataset.stereo || null) === (tool.stereo || null)) ||
      (tt === 'atom' && tool.kind === 'atom' && btn.dataset.el === tool.el) ||
      (tt === 'ring' && tool.kind === 'ring' && +btn.dataset.size === tool.size &&
        (btn.dataset.aromatic === '1') === tool.aromatic);
    btn.classList.toggle('active', active);
  }
  // 周期表のボタン: 上に並んでいない元素を選んでいるときは、その元素を表示
  {
    const shown = tool.kind === 'atom' && !document.querySelector(`[data-tool="atom"][data-el="${tool.el}"]`);
    document.getElementById('ptable-btn').classList.toggle('active', shown);
    document.getElementById('ptable-label').textContent = shown ? tool.el : '周期表';
  }
  document.getElementById('hint').textContent = tool.kind === 'icosa' && tool.variant === 'zncage' ? 'クリックした位置に亜鉛錯体のテンプレートを置く。' : tool.kind === 'usertpl' ? 'クリックした位置にマイテンプレートを置く。' : HINTS[tool.kind];
  svg.style.cursor = tool.kind === 'select' ? 'default' : 'crosshair';
}

for (const btn of document.querySelectorAll('[data-tool]')) {
  btn.addEventListener('click', () => {
    const tt = btn.dataset.tool;
    if (tt.startsWith('bond')) setTool({ kind: 'bond', order: +tt.slice(4), stereo: btn.dataset.stereo || null });
    else if (tt === 'atom') setTool({ kind: 'atom', el: btn.dataset.el });
    else if (tt === 'arrow') setTool({ kind: 'arrow', arrow: btn.dataset.arrow });
    else if (tt === 'charge') setTool({ kind: 'charge', delta: +btn.dataset.delta });
    else if (tt === 'symbol') setTool({ kind: 'symbol', sym: btn.dataset.sym, font: btn.dataset.font, italic: btn.dataset.italic === '1' });
    else if (tt === 'legend') setTool({ kind: 'legend', solid: btn.dataset.solid === '1' });
    else if (tt === 'shape') setTool({ kind: 'shape', ball: btn.dataset.ball === '1' });
    else if (tt === 'icosa') setTool({ kind: 'icosa', variant: btn.dataset.variant || 'plain' });
    else if (tt === 'ring') setTool({ kind: 'ring', size: +btn.dataset.size, aromatic: btn.dataset.aromatic === '1' });
    else setTool({ kind: tt });
  });
}
document.getElementById('undo').addEventListener('click', undo);
document.getElementById('redo').addEventListener('click', redo);
document.getElementById('clear').addEventListener('click', () => {
  if (!mol.atoms.length) return;
  commit();
  mol = { atoms: [], bonds: [], arrows: [], texts: [], brackets: [], shapes: [], fills: [] };
  selection.clear();
  changed();
});

// =========================================================
// テキストの入力（画面に重ねた入力欄で編集し、確定したら図に戻す）
// =========================================================
const textEditor = document.getElementById('text-editor');
const textBar = document.getElementById('text-bar');

const escapeHtml = str => str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// "rgb(255, 0, 0)" や "#f00" を "#ff0000" に
function cssColorHex(v) {
  if (!v) return '';
  let m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return '#' + m.slice(1, 4).map(x => (+x).toString(16).padStart(2, '0')).join('');
  m = v.match(/^#([0-9a-f]{3})$/i);
  if (m) return '#' + m[1].split('').map(x => x + x).join('').toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '';
}

function runsToHtml(runs) {
  return runs.map(r => {
    const h = escapeHtml(r.t).replace(/\n/g, '<br>');
    let x = r.v === 'sup' ? `<sup>${h}</sup>` : r.v === 'sub' ? `<sub>${h}</sub>` : h;
    if (r.i) x = `<i>${x}</i>`;
    if (r.b) x = `<b>${x}</b>`;
    if (r.c) x = `<span style="color:${r.c}">${x}</span>`;
    return x;
  }).join('');
}

// 入力欄の中身を runs に変換する
function htmlToRuns(root) {
  const runs = [];
  // f: { b: 太字, i: 斜体 }
  const push = (t, v, f = {}) => {
    if (!t) return;
    const last = runs[runs.length - 1];
    if (last && last.v === v && !!last.b === !!f.b && !!last.i === !!f.i && (last.c || '') === (f.c || '')) { last.t += t; return; }
    const r = { t, v };
    if (f.b) r.b = true;
    if (f.i) r.i = true;
    if (f.c) r.c = f.c;
    runs.push(r);
  };
  const walk = (node, v, isFirstBlock, f = {}) => {
    for (const [i, c] of [...node.childNodes].entries()) {
      if (c.nodeType === Node.TEXT_NODE) { push(c.textContent.replace(/\u200b/g, ''), v, f); continue; }
      if (c.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = c.tagName;
      if (tag === 'BR') { push('\n', v, f); continue; }
      const nf = { ...f };
      const st = c.style || {};
      if (tag === 'B' || tag === 'STRONG' || st.fontWeight === 'bold' || +st.fontWeight >= 600) nf.b = true;
      if (st.fontWeight === 'normal' || (st.fontWeight && +st.fontWeight < 600)) nf.b = false;
      if (tag === 'I' || tag === 'EM' || st.fontStyle === 'italic') nf.i = true;
      if (st.fontStyle === 'normal') nf.i = false;
      const cc = cssColorHex(st.color || (tag === 'FONT' && c.getAttribute('color')) || '');
      if (cc) nf.c = cc === '#000000' ? undefined : cc;
      let nv = v;
      if (tag === 'SUP') nv = 'sup';
      else if (tag === 'SUB') nv = 'sub';
      else if (c.style && c.style.verticalAlign === 'super') nv = 'sup';
      else if (c.style && c.style.verticalAlign === 'sub') nv = 'sub';
      const block = tag === 'DIV' || tag === 'P';
      if (block && (runs.length || i > 0)) push('\n', 'n');
      walk(c, nv, false, nf);
    }
  };
  walk(root, 'n', true);
  // 末尾の改行を取り除く
  while (runs.length) {
    const last = runs[runs.length - 1];
    last.t = last.t.replace(/\n+$/, '');
    if (last.t) break;
    runs.pop();
  }
  return runs;
}

function startTextEdit(t, isNew) {
  if (!t) return;
  editing_pendingSize = null;
  editing_pendingFont = null;
  editing_sizeChanged = false;
  document.getElementById('font-family').value = t.font || mol.font || 'Arial';
  document.getElementById('font-size').value = t.size || style.fontSize;
  document.getElementById('font-size-main').value = t.size || style.fontSize;
  editing = { id: t.id, isNew, obj: t };
  savedRange = null;
  selection.clear();
  render();
  const r = svg.getBoundingClientRect();
  const mr = svg.parentElement.getBoundingClientRect();
  const k = scale();
  const fsPx = (t.size || style.fontSize) * k;
  textEditor.style.fontSize = fsPx + 'px';
  textEditor.style.fontFamily = textFont(t);
  textEditor.style.left = (r.left - mr.left + view.ox + t.x * k - 3) + 'px';
  textEditor.style.top = (r.top - mr.top + view.oy + t.y * k - fsPx * 1.02 - 2) + 'px';
  textEditor.innerHTML = runsToHtml(t.runs);
  textEditor.hidden = false;
  textBar.hidden = false;
  positionTextBar();
  textEditor.focus();
  // カーソルを末尾へ
  const sel = window.getSelection();
  sel.selectAllChildren(textEditor);
  sel.collapseToEnd();
  updateScriptButtons();
}

// 文字サイズ欄などを操作した後、入力欄のカーソル位置を元に戻すため記録しておく
let savedRange = null;
document.addEventListener('selectionchange', () => {
  const sel = window.getSelection();
  if (editing && sel.rangeCount && textEditor.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
});
function refocusEditor() {
  textEditor.focus();
  if (savedRange) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
}

function positionTextBar() {
  textBar.style.left = textEditor.style.left;
  textBar.style.top = (parseFloat(textEditor.style.top) - 40) + 'px';
}

function finishTextEdit(cancel = false) {
  if (!editing) return;
  const { obj, isNew } = editing;
  const runs = cancel ? obj.runs : htmlToRuns(textEditor);
  editing = null;
  textEditor.hidden = true;
  textBar.hidden = true;
  textEditor.innerHTML = '';
  const empty = !runs.some(r => r.t.trim());
  const changedText = JSON.stringify(runs) !== JSON.stringify(obj.runs) || editing_sizeChanged;
  editing_sizeChanged = false;
  if (isNew) {
    if (!empty && !cancel) { commit(); obj.runs = runs; if (editing_pendingSize) obj.size = editing_pendingSize; if (editing_pendingFont) obj.font = editing_pendingFont; mol.texts.push(obj); changed(); return; }
  } else if (changedText) {
    commit();
    if (empty) deleteText(obj.id); else { obj.runs = runs; if (editing_pendingSize) obj.size = editing_pendingSize; if (editing_pendingFont) obj.font = editing_pendingFont; }
    changed();
    return;
  }
  render();
}

// 選択中の文字（またはこれから打つ文字）を 標準 / 上付き / 下付き にする
function setScript(v) {
  refocusEditor();
  const isSup = document.queryCommandState('superscript');
  const isSub = document.queryCommandState('subscript');
  if (isSup) document.execCommand('superscript');
  if (isSub) document.execCommand('subscript');
  if (v === 'sup') document.execCommand('superscript');
  if (v === 'sub') document.execCommand('subscript');
  updateScriptButtons();
}

function updateScriptButtons() {
  if (!editing) return;
  const sup = document.queryCommandState('superscript');
  const sub = document.queryCommandState('subscript');
  for (const b of textBar.querySelectorAll('[data-script]')) {
    const v = b.dataset.script;
    b.classList.toggle('active', (v === 'sup' && sup) || (v === 'sub' && sub) || (v === 'n' && !sup && !sub));
  }
  for (const b of textBar.querySelectorAll('[data-fmt]')) b.classList.toggle('active', document.queryCommandState(b.dataset.fmt));
}
// 選んだ文字（またはこれから打つ文字）の色を変える
function applyTextColor(color) {
  refocusEditor();
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('foreColor', false, color);
  document.execCommand('styleWithCSS', false, false);
  const tc = document.getElementById('text-color');
  if (tc) tc.dataset.color = color;
}
// 太字・斜体の切り替え（選んだ文字、またはこれから打つ文字）
function toggleFormat(cmd) {
  refocusEditor();
  document.execCommand('styleWithCSS', false, false);
  document.execCommand(cmd);
  updateScriptButtons();
}

for (const b of textBar.querySelectorAll('button')) b.addEventListener('mousedown', e => e.preventDefault());   // 入力欄のフォーカスを保つ
for (const b of textBar.querySelectorAll('[data-script]')) b.addEventListener('click', () => setScript(b.dataset.script));
for (const b of textBar.querySelectorAll('[data-fmt]')) b.addEventListener('click', () => toggleFormat(b.dataset.fmt));
// 入力中に色ボタンを押しても入力欄から抜けないようにする（選んだ文字の色を変えるため）
document.addEventListener('mousedown', e => {
  if ((editing || labelInput) && e.target.closest && e.target.closest('.swatch, .fly-face, .fly-caret, .color-pal-btn') && !e.target.closest('#text-bar')) e.preventDefault();
}, true);
{
  const tc = document.getElementById('text-color');
  if (tc) tc.addEventListener('click', () => ColorPalette.open(tc, tc.dataset.color || '#000000', (c, preview) => { if (!preview) applyTextColor(c); }));
}
{
  const pb = document.getElementById('color-pal-btn');
  pb.addEventListener('click', () => ColorPalette.open(pb, tool.color, (c, preview) => { if (!preview) applyColor(c); }));
}
textEditor.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); finishTextEdit(); return; }
  const mod = e.metaKey || e.ctrlKey;
  // ⌘+Shift+= で上付き、⌘+= で下付き（ChemDraw と同じ）、⌘+0 で標準
  if (mod && (e.key === '+' || (e.key === '=' && e.shiftKey))) { e.preventDefault(); setScript('sup'); return; }
  if (mod && e.key === '=') { e.preventDefault(); setScript('sub'); return; }
  if (mod && e.key === '0') { e.preventDefault(); setScript('n'); return; }
  if (mod && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); toggleFormat('bold'); return; }
  if (mod && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); toggleFormat('italic'); return; }
  e.stopPropagation();
});
textEditor.addEventListener('keyup', updateScriptButtons);
textEditor.addEventListener('mouseup', updateScriptButtons);
textEditor.addEventListener('blur', () => {
  // ツールバーのボタンを押したときはフォーカスが戻るので、少し待ってから確定
  setTimeout(() => {
    const ae = document.activeElement;
    if (editing && ae !== textEditor && !textBar.contains(ae) && !(ae && (ae.id === 'color-input' || ae.id === 'font-family')) && !ColorPalette.contains(ae)) finishTextEdit();
  }, 150);
});

// =========================================================
// 色とレイヤー
// =========================================================
// 選択中のもの（原子・結合・矢印・テキスト・括弧・丸）に色をつける。新しく描く丸の色にもなる
function applyColor(color) {
  if (!validColor(color)) return;
  tool.color = color;
  for (const sw of document.querySelectorAll('.swatch[data-color]')) sw.classList.toggle('active', sw.dataset.color.toLowerCase() === color.toLowerCase());
  document.getElementById('color-input').value = color;
  if (editing) { applyTextColor(color); return; }
  if (labelInput && labelInput.setLabelColor) { labelInput.setLabelColor(color); return; }
  if (!selection.size) return;
  commit();
  const getters = { a: atomById, b: bondById, w: arrowById, t: textById, k: bracketById, e: shapeById, f: fillById };
  for (const key of selection) {
    const obj = getters[key[0]] && getters[key[0]](+key.slice(1));
    if (!obj) continue;
    if (color.toLowerCase() === '#000000' && key[0] !== 'e' && key[0] !== 'f') delete obj.color; else obj.color = color;
  }
  changed();
}

function setLayer(layer) {
  const shapes = [...selection].filter(k => k[0] === 'e').map(k => shapeById(+k.slice(1))).filter(Boolean);
  const fills = [...selection].filter(k => k[0] === 'f').map(k => fillById(+k.slice(1))).filter(Boolean);
  const bonds = [...selection].filter(k => k[0] === 'b').map(k => bondById(+k.slice(1))).filter(Boolean);
  if (!shapes.length && !fills.length && !bonds.length) return;
  commit();
  // 結合: 前面へ = 手前に描いて白い縁で後ろの線を切る、背面へ = 奥に描く
  for (const b of bonds) b.depth = layer === 'front' ? 1 : -1;
  for (const f of fills) {
    f.layer = layer;
    mol.fills = mol.fills.filter(x => x !== f);
    if (layer === 'front') mol.fills.push(f); else mol.fills.unshift(f);
  }
  for (const sh of shapes) {
    sh.layer = layer;
    // 同じレイヤーの中でも一番前（後ろ）に並べ替える
    mol.shapes = mol.shapes.filter(x => x !== sh);
    if (layer === 'front') mol.shapes.push(sh); else mol.shapes.unshift(sh);
  }
  changed();
}

for (const sw of document.querySelectorAll('.swatch[data-color]')) {
  sw.style.background = sw.dataset.color;
  sw.addEventListener('click', () => applyColor(sw.dataset.color));
}
document.getElementById('color-input').addEventListener('change', e => applyColor(e.target.value));
// フォント: 入力中のテキスト → そのテキスト、テキストを選んでいる → そのテキスト、何も選んでいない → 図全体
document.getElementById('font-family').addEventListener('change', e => {
  const f = e.target.value;
  if (editing) {
    editing_pendingFont = f;
    editing_sizeChanged = true;
    textEditor.style.fontFamily = FONTS[f];
    refocusEditor();
    return;
  }
  const texts = [...selection].filter(k => k[0] === 't').map(k => textById(+k.slice(1))).filter(Boolean);
  commit();
  if (texts.length) { for (const t of texts) t.font = f; showToast(`選んだテキストのフォント: ${f}`); }
  else {
    mol.font = f;
    for (const t of mol.texts) delete t.font;   // 図全体をそろえる
    showToast(`図全体のフォント: ${f}（原子の記号とテキスト）`);
  }
  changed();
});
{
  const pb = document.getElementById('ptable-btn');
  pb.addEventListener('click', () => PeriodicTable.open(pb, tool.kind === 'atom' ? tool.el : null, el => setTool({ kind: 'atom', el })));
}
// 矢印の太さ: 選んでいる矢印に反映し、これから描く矢印にも使う
for (const b of document.querySelectorAll('[data-aw]')) b.addEventListener('click', () => {
  const f = +b.dataset.aw;
  tool.arrowWidth = f;
  for (const x of document.querySelectorAll('[data-aw]')) x.classList.toggle('active', x === b);
  const arrows = [...selection].filter(k => k[0] === 'w').map(k => arrowById(+k.slice(1))).filter(Boolean);
  if (!arrows.length) { showToast(`これから描く矢印の太さ: ${b.title.replace('矢印の太さ: ', '')}`); return; }
  commit();
  for (const ar of arrows) { if (f === 1) delete ar.w; else ar.w = f; }
  changed();
});
document.getElementById('to-front').addEventListener('click', () => setLayer('front'));
document.getElementById('to-back').addEventListener('click', () => setLayer('back'));

// =========================================================
// 装飾（なし・影・光彩・つや）: 選択中の塗りつぶしと丸、これから塗るものに使う
// =========================================================
function applyEffect(name) {
  // 「なし」は全部外す。影・光彩・つやは押すたびに付け外しでき、同時にいくつでも選べる
  let set = new Set((tool.effect || 'none').split('+').filter(x => x && x !== 'none'));
  if (name === 'none') set.clear();
  else set.has(name) ? set.delete(name) : set.add(name);
  const fx = ['shadow', 'glow', 'shine'].filter(x => set.has(x)).join('+') || 'none';
  tool.effect = fx;
  for (const b of document.querySelectorAll('[data-effect]')) b.classList.toggle('active', b.dataset.effect === 'none' ? fx === 'none' : set.has(b.dataset.effect));
  const targets = [...selection].filter(k => k[0] === 'f' || k[0] === 'e')
    .map(k => (k[0] === 'f' ? fillById : shapeById)(+k.slice(1))).filter(Boolean);
  if (!targets.length) return;
  commit();
  for (const o of targets) {
    o.effect = fx;
  }
  changed();
}
for (const b of document.querySelectorAll('[data-effect]')) b.addEventListener('click', () => applyEffect(b.dataset.effect));

// =========================================================
// 整列（左・左右中央・右／上・上下中央・下）
// 選択したものを「分子ごと・テキストごと・矢印ごと」のまとまりに分けて、外枠をそろえる
// =========================================================
function selectionGroups() {
  const groups = [];
  const atomIds = new Set(selectedAtomIds());
  // 分子: つながった原子をひとまとまりに
  const seen = new Set();
  for (const id of atomIds) {
    if (seen.has(id)) continue;
    const comp = [], stack = [id];
    seen.add(id);
    while (stack.length) {
      const v = stack.pop();
      comp.push(atomById(v));
      for (const b of bondsOf(v)) {
        const w = b.a === v ? b.b : b.a;
        if (atomIds.has(w) && !seen.has(w)) { seen.add(w); stack.push(w); }
      }
    }
    const pad = style.fontSize * 0.35;
    groups.push({ pts: comp, box: boxOf(comp.map(a => isLabeled(a) ? [{ x: a.x - pad, y: a.y - pad }, { x: a.x + pad, y: a.y + pad }] : [a]).flat()) });
  }
  for (const key of selection) {
    const id = +key.slice(1);
    if (key[0] === 't') {
      const t = textById(id), b = textBoxes.get(id);
      if (t && b) groups.push({ pts: [t], box: { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height } });
    } else if (key[0] === 'w') {
      const ar = arrowById(id);
      if (ar) groups.push({ pts: [ar.p1, ar.p2], box: boxOf([ar.p1, ar.p2]) });
    } else if (key[0] === 'k') {
      const br = bracketById(id);
      if (br) groups.push({ pts: [br.p1, br.p2], box: boxOf([br.p1, br.p2]) });
    } else if (key[0] === 'e') {
      const sh = shapeById(id);
      if (sh) groups.push({ pts: [sh.c], box: { x0: sh.c.x - sh.r, y0: sh.c.y - sh.r, x1: sh.c.x + sh.r, y1: sh.c.y + sh.r } });
    }
  }
  return groups;
}
function boxOf(pts) {
  return { x0: Math.min(...pts.map(q => q.x)), y0: Math.min(...pts.map(q => q.y)), x1: Math.max(...pts.map(q => q.x)), y1: Math.max(...pts.map(q => q.y)) };
}
function alignSelection(mode) {
  const groups = selectionGroups();
  if (groups.length < 2) { showToast('そろえたい分子・テキスト・矢印などを2つ以上選んでください（Shift+クリックや範囲選択）'); return; }
  const all = { x0: Math.min(...groups.map(g => g.box.x0)), x1: Math.max(...groups.map(g => g.box.x1)), y0: Math.min(...groups.map(g => g.box.y0)), y1: Math.max(...groups.map(g => g.box.y1)) };
  commit();
  for (const g of groups) {
    let dx = 0, dy = 0;
    const b = g.box;
    if (mode === 'left') dx = all.x0 - b.x0;
    if (mode === 'right') dx = all.x1 - b.x1;
    if (mode === 'hcenter') dx = (all.x0 + all.x1) / 2 - (b.x0 + b.x1) / 2;
    if (mode === 'top') dy = all.y0 - b.y0;
    if (mode === 'bottom') dy = all.y1 - b.y1;
    if (mode === 'vcenter') dy = (all.y0 + all.y1) / 2 - (b.y0 + b.y1) / 2;
    for (const q of g.pts) { q.x += dx; q.y += dy; }
  }
  changed();
}
for (const b of document.querySelectorAll('[data-align]')) b.addEventListener('click', () => alignSelection(b.dataset.align));

// =========================================================
// ChemDraw 形式（.cdx）で保存
// =========================================================
let lastFileName = 'structure';
function saveCdx() {
  if (editing) finishTextEdit();
  const labels = new Map();
  for (const a of mol.atoms) {
    if (!isLabeled(a)) continue;
    const h = implicitH(a);
    labels.set(a.id, a.el + (h ? 'H' + (h > 1 ? h : '') : ''));
  }
  try {
    const buf = CDX.write({ mol, style, labels, textBoxes });
    const blob = new Blob([buf], { type: 'chemical/x-cdx' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = lastFileName + '.cdx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast(`「${lastFileName}.cdx」を保存しました（ダウンロードフォルダ）`);
  } catch (e) {
    console.error(e);
    showToast('保存できませんでした: ' + e.message);
  }
}
// ---------------------------------------------------------
// 画像の書き出し用に、選択枠などを除いたきれいな SVG を作る（単位は pt）
// ---------------------------------------------------------
const STYLE_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-miterlimit', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor'];
function getCleanSvg() {
  if (editing) finishTextEdit();
  if (!mol.atoms.length && !mol.texts.length && !mol.arrows.length && !mol.shapes.length && !mol.brackets.length) return null;
  const saved = { selection, hover, pointer, drag };
  selection = new Set(); hover = null; pointer = null; drag = null;
  render();
  try {
    const root = svg.querySelector(':scope > g');
    const bb = root.getBBox();
    const hasFx = [...mol.fills, ...mol.shapes].some(o => o.effect && o.effect !== 'none');
    const m = 4 + (hasFx ? style.bondLength * 0.6 : 0);
    const x = bb.x - m, y = bb.y - m, w = bb.width + 2 * m, h = bb.height + 2 * m;
    const clone = svg.cloneNode(true);
    // 計算済みのスタイルを属性として書き込む（CSS がなくても同じ見た目になるように）
    const orig = svg.querySelectorAll('*'), copy = clone.querySelectorAll('*');
    for (let i = 0; i < orig.length; i++) {
      const o = orig[i], c = copy[i];
      if (o.closest('defs')) continue;
      const cs = getComputedStyle(o);
      for (const prop of STYLE_PROPS) {
        const v = cs.getPropertyValue(prop);
        if (v && !(prop === 'font-family' && !['text', 'tspan'].includes(o.tagName))) c.setAttribute(prop, v);
      }
      c.removeAttribute('class');
      c.removeAttribute('style');
    }
    const croot = clone.querySelector(':scope > g');
    croot.removeAttribute('transform');
    for (const a of ['class', 'style', 'id', 'aria-label', 'role', 'tabindex']) clone.removeAttribute(a);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    clone.setAttribute('width', w + 'pt');
    clone.setAttribute('height', h + 'pt');
    return { svgEl: clone, wPt: w, hPt: h };
  } finally {
    ({ selection, hover, pointer, drag } = saved);
    render();
  }
}
ExportImg.init({ getCleanSvg, showToast, baseName: () => lastFileName });

// =========================================================
// 構造を整える（ChemDraw の Clean Up と同じ考え方）: 環の外の結合を標準の長さ・120° にそろえる
// 環（環が縮合したまとまり）は形を変えずにそのまま動かす。単独のゆがんだ環は正多角形に直す
// =========================================================
async function cleanStructure() {
  const sel = selectedAtomIds();
  // 対象: 選んだ原子を含む分子（何も選んでいなければ全部）
  const adj = new Map(mol.atoms.map(a => [a.id, []]));
  for (const b of mol.bonds) { if (adj.has(b.a) && adj.has(b.b)) { adj.get(b.a).push(b); adj.get(b.b).push(b); } }
  const comps = [], seen = new Set();
  for (const a of mol.atoms) {
    if (seen.has(a.id)) continue;
    const comp = [], st = [a.id]; seen.add(a.id);
    while (st.length) { const u = st.pop(); comp.push(u); for (const b of adj.get(u)) { const v = otherEnd(b, u); if (!seen.has(v)) { seen.add(v); st.push(v); } } }
    if (!sel.size || comp.some(id => sel.has(id))) comps.push(comp);
  }
  if (!comps.length) { showToast('整える構造がありません'); return; }
  // 橋（環に入っていない結合）を求める
  const disc = new Map(), low = new Map(), bridges = new Set();
  let time = 0;
  for (const comp of comps) {
    const stack = [[comp[0], null, 0]];
    disc.set(comp[0], time); low.set(comp[0], time); time++;
    while (stack.length) {
      const top = stack[stack.length - 1], [u, pb] = top, list = adj.get(u);
      if (top[2] < list.length) {
        const b = list[top[2]++];
        if (b === pb) continue;
        const v = otherEnd(b, u);
        if (!disc.has(v)) { disc.set(v, time); low.set(v, time); time++; stack.push([v, b, 0]); }
        else low.set(u, Math.min(low.get(u), disc.get(v)));
      } else {
        stack.pop();
        if (stack.length) { const p = stack[stack.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(u))); if (low.get(u) > disc.get(p)) bridges.add(pb); }
      }
    }
  }
  // 環のまとまり（橋以外の結合でつながる原子）
  const group = new Map();
  for (const comp of comps) for (const id of comp) {
    if (group.has(id)) continue;
    const g = [], st = [id]; group.set(id, g);
    while (st.length) { const u = st.pop(); g.push(u); for (const b of adj.get(u)) { if (bridges.has(b)) continue; const v = otherEnd(b, u); if (!group.has(v)) { group.set(v, g); st.push(v); } } }
  }
  commit();
  const L = style.bondLength;
  // 直した環は、辺の向きが 30° 刻みになるよう中心のまわりで少し回す（教科書と同じ向きに）
  const snapGroup = (ids, bondsIn) => {
    const pts = ids.map(atomById), n = pts.length;
    const cx = pts.reduce((t, a) => t + a.x, 0) / n, cy = pts.reduce((t, a) => t + a.y, 0) / n;
    const b = bondsIn[0], A = atomById(b.a), B = atomById(b.b);
    const t0 = Math.atan2(B.y - A.y, B.x - A.x), step = Math.PI / 6;
    const d = Math.round(t0 / step) * step - t0, c = Math.cos(d), si = Math.sin(d);
    for (const p of pts) { const x = p.x - cx, y = p.y - cy; p.x = cx + x * c - y * si; p.y = cy + x * si + y * c; }
  };
  // 縮合した環（ナフタレンなど）がゆがんでいたら、OpenChemLib で理想の形を作り、元の向きに合わせて置き直す
  for (const g of new Set(group.values())) {
    if (g.length < 5) continue;
    const inG = new Set(g);
    const gb = mol.bonds.filter(b => inG.has(b.a) && inG.has(b.b));
    if (gb.length <= g.length) continue;   // 単独の環はあとで
    if (g.some(id => gb.filter(b => b.a === id || b.b === id).length > 3)) continue;   // かご形（正二十面体など）は触らない
    if (!gb.some(b => Math.abs(dist(atomById(b.a), atomById(b.b)) - L) > L * 0.04)) continue;
    let OCL;
    try { OCL = await Model3D.loadOCL(); } catch (e) { continue; }
    try {
      const idx = new Map(g.map((id, n) => [id, n]));
      const m = new OCL.Molecule(g.length, gb.length);
      for (const id of g) { const a = atomById(id); let z = 6; try { if (isLabeled(a) && ELEMENT_SET.has(a.el)) z = OCL.Molecule.getAtomicNoFromLabel(a.el); } catch (e) { z = 6; } m.addAtom(z); }
      for (const b of gb) m.setBondOrder(m.addBond(idx.get(b.a), idx.get(b.b)), Math.min(3, b.order || 1));
      m.inventCoordinates();
      let P = g.map((_, n) => [m.getAtomX(n), -m.getAtomY(n)]);
      const ml = gb.reduce((t, b) => t + Math.hypot(P[idx.get(b.a)][0] - P[idx.get(b.b)][0], P[idx.get(b.a)][1] - P[idx.get(b.b)][1]), 0) / gb.length || 1;
      P = P.map(([x, y]) => [x * L / ml, y * L / ml]);
      const Q = g.map(id => { const a = atomById(id); return [a.x, a.y]; });
      const cen = A => [A.reduce((t, p) => t + p[0], 0) / A.length, A.reduce((t, p) => t + p[1], 0) / A.length];
      const cq = cen(Q);
      let best = null;
      for (const flip of [1, -1]) {
        const R0 = P.map(([x, y]) => [x, y * flip]), cp = cen(R0);
        const Pc = R0.map(([x, y]) => [x - cp[0], y - cp[1]]), Qc = Q.map(([x, y]) => [x - cq[0], y - cq[1]]);
        let sn = 0, cs = 0;
        Pc.forEach(([x, y], i) => { sn += x * Qc[i][1] - y * Qc[i][0]; cs += x * Qc[i][0] + y * Qc[i][1]; });
        const t = Math.atan2(sn, cs), c = Math.cos(t), si = Math.sin(t);
        const out = Pc.map(([x, y]) => [x * c - y * si + cq[0], x * si + y * c + cq[1]]);
        const err = out.reduce((e, p, i) => e + (p[0] - Q[i][0]) ** 2 + (p[1] - Q[i][1]) ** 2, 0);
        if (!best || err < best.err) best = { err, out };
      }
      g.forEach((id, i) => { const a = atomById(id); a.x = best.out[i][0]; a.y = best.out[i][1]; if (a.z) a.z = 0; });
      snapGroup(g, gb);
    } catch (e) { /* 形を作れなかった環はそのまま */ }
  }
  // 単独の環（縮合していない）がゆがんでいたら正多角形に
  for (const g of new Set(group.values())) {
    if (g.length < 3) continue;
    const inG = new Set(g);
    const gb = mol.bonds.filter(b => inG.has(b.a) && inG.has(b.b));
    if (gb.length !== g.length || g.some(id => gb.filter(b => b.a === id || b.b === id).length !== 2)) continue;
    const order = [g[0]];
    while (order.length < g.length) { const u = order[order.length - 1]; const nb = gb.filter(b => b.a === u || b.b === u).map(b => otherEnd(b, u)).find(v => !order.includes(v)); if (nb == null) break; order.push(nb); }
    if (order.length !== g.length) continue;
    const pts = order.map(atomById), n = pts.length;
    const cx = pts.reduce((t, a) => t + a.x, 0) / n, cy = pts.reduce((t, a) => t + a.y, 0) / n;
    const R = L / (2 * Math.sin(Math.PI / n));
    let area = 0; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p.x * q.y - q.x * p.y; }
    const dir = area > 0 ? 1 : -1, a0 = Math.atan2(pts[0].y - cy, pts[0].x - cx);
    const bad = pts.some((p, i) => Math.abs(dist(p, pts[(i + 1) % n]) - L) > L * 0.03) || pts.some(p => Math.abs(dist(p, { x: cx, y: cy }) - R) > L * 0.03);
    if (!bad) continue;
    pts.forEach((p, i) => { const t = a0 + dir * i * 2 * Math.PI / n; p.x = cx + R * Math.cos(t); p.y = cy + R * Math.sin(t); if (p.z) p.z = 0; });
    snapGroup(order, gb);
  }
  const orig = new Map(mol.atoms.map(a => [a.id, { x: a.x, y: a.y }]));
  const norm = t => { t %= 2 * Math.PI; return t < 0 ? t + 2 * Math.PI : t; };
  const angDiff = (p, q) => { const d = Math.abs(norm(p) - norm(q)); return Math.min(d, 2 * Math.PI - d); };
  for (const comp of comps) {
    // 動かさない基準: いちばん大きい環のまとまり（なければ結合の多い原子）
    let root = null;
    for (const id of comp) { const g = group.get(id); if (!root || g.length > root.length || (g.length === root.length && adj.get(g[0]).length > adj.get(root[0]).length)) root = g; }
    if (root.length === 1) root = [comp.reduce((m, id) => adj.get(id).length > adj.get(m).length ? id : m, comp[0])];
    const placed = new Set(root), queue = [...root];
    while (queue.length) {
      const u = queue.shift(), A = atomById(u);
      const todo = adj.get(u).filter(b => !placed.has(otherEnd(b, u)));
      if (!todo.length) continue;
      const exist = adj.get(u).filter(b => placed.has(otherEnd(b, u))).map(b => { const v = atomById(otherEnd(b, u)); return Math.atan2(v.y - A.y, v.x - A.x); });
      const want = todo.map(b => { const v = orig.get(otherEnd(b, u)), o = orig.get(u); return Math.atan2(v.y - o.y, v.x - o.x); });
      let dirs;
      const linear = todo.length === 1 && exist.length === 1 && (todo[0].order === 3 || adj.get(u).some(b => b.order === 3) || (adj.get(u).length === 2 && adj.get(u).every(b => b.order === 2)));
      if (exist.length === 0) {
        const t0 = Math.round(want[0] / (Math.PI / 6)) * (Math.PI / 6);
        dirs = todo.map((_, i) => t0 + i * 2 * Math.PI / todo.length);
      } else if (exist.length === 1 && todo.length === 1) {
        const c = linear ? [exist[0] + Math.PI] : [exist[0] + 2 * Math.PI / 3, exist[0] - 2 * Math.PI / 3];
        dirs = [c.reduce((m, t) => angDiff(t, want[0]) < angDiff(m, want[0]) ? t : m, c[0])];
      } else {
        // いちばん広いすき間に等間隔で並べる（元の向きの順を保つ）
        const ex = exist.map(norm).sort((p, q) => p - q);
        let gs = ex[ex.length - 1], gap = ex[0] + 2 * Math.PI - ex[ex.length - 1];
        for (let i = 1; i < ex.length; i++) if (ex[i] - ex[i - 1] > gap) { gap = ex[i] - ex[i - 1]; gs = ex[i - 1]; }
        const slots = todo.map((_, i) => gs + gap * (i + 1) / (todo.length + 1));
        const rel = want.map((t, i) => [norm(t - gs), i]).sort((p, q) => p[0] - q[0]);
        dirs = []; rel.forEach(([, i], k) => { dirs[i] = slots[k]; });
      }
      todo.forEach((b, i) => {
        const vId = otherEnd(b, u), V = atomById(vId);
        const nx = A.x + L * Math.cos(dirs[i]), ny = A.y + L * Math.sin(dirs[i]);
        const g = group.get(vId);
        const dx = nx - V.x, dy = ny - V.y;
        for (const id of (g.length > 1 ? g : [vId])) { const W = atomById(id); W.x += dx; W.y += dy; placed.add(id); queue.push(id); }
      });
    }
  }
  changed();
  showToast('結合の長さと角度を整えました（⌘Z で元に戻せます）');
}
// =========================================================
// コピー・切り取り・貼り付け（⌘C / ⌘X / ⌘V、⌘D で複製）
// BoronDraw どうし（別のタブも）では構造のまま、ほかのアプリ（PowerPoint など）には画像として貼れる
// =========================================================
const CLIP_MARK = 'BoronDraw-clip-v1';
let clip = null, pasteCount = 0, pasteHandled = false;
function selectedSubset() {
  const keys = [...selection];
  const atomIds = new Set(keys.filter(k => k[0] === 'a').map(k => +k.slice(1)));
  for (const k of keys) if (k[0] === 'b') { const b = bondById(+k.slice(1)); if (b) { atomIds.add(b.a); atomIds.add(b.b); } }
  const pick = (arr, ch) => arr.filter(o => selection.has(ch + o.id));
  const sub = {
    atoms: mol.atoms.filter(a => atomIds.has(a.id)),
    bonds: mol.bonds.filter(b => atomIds.has(b.a) && atomIds.has(b.b)),
    arrows: pick(mol.arrows, 'w'), texts: pick(mol.texts, 't'), brackets: pick(mol.brackets, 'k'), shapes: pick(mol.shapes, 'e'),
    fills: mol.fills.filter(f => selection.has('f' + f.id) || f.atoms.every(id => atomIds.has(id))).filter(f => f.atoms.every(id => atomIds.has(id))),
  };
  const n = sub.atoms.length + sub.arrows.length + sub.texts.length + sub.brackets.length + sub.shapes.length;
  return n ? JSON.parse(JSON.stringify(sub)) : null;
}
function copySelection(cut, quiet) {
  if (editing) return false;
  const sub = selectedSubset();
  if (!sub) { if (!quiet) showToast('コピーするものを選択ツールで選んでください'); return false; }
  clip = { mark: CLIP_MARK, mol: sub };
  pasteCount = 0;
  if (quiet) return true;
  const json = JSON.stringify(clip);
  // 画像（選んだものだけ）も一緒にクリップボードへ。PowerPoint や Word にそのまま貼れる
  const pngPromise = (async () => {
    const savedMol = mol, savedSel = selection;
    mol = { ...sub, font: savedMol.font };
    let got;
    try { got = getCleanSvg(); } finally { mol = savedMol; selection = savedSel; render(); }
    if (!got) throw new Error('empty');
    const c = await ExportImg.svgToCanvas(new XMLSerializer().serializeToString(got.svgEl), got.wPt, got.hPt, 300, null);
    return new Promise(r => c.toBlob(r, 'image/png'));
  })();
  const textBlob = new Blob([json], { type: 'text/plain' });
  let wrote = false;
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      navigator.clipboard.write([new ClipboardItem({ 'text/plain': textBlob, 'image/png': pngPromise })]).catch(() => navigator.clipboard.writeText(json).catch(() => {}));
      wrote = true;
    }
  } catch (e) { /* 下で文字だけ書く */ }
  if (!wrote && navigator.clipboard) navigator.clipboard.writeText(json).catch(() => {});
  pngPromise.catch(() => {});
  if (cut) {
    commit();
    for (const key of selection) {
      if (key[0] === 'b') deleteBond(+key.slice(1));
      if (key[0] === 'w') deleteArrow(+key.slice(1));
      if (key[0] === 't') deleteText(+key.slice(1));
      if (key[0] === 'k') deleteBracket(+key.slice(1));
      if (key[0] === 'e') deleteShape(+key.slice(1));
      if (key[0] === 'f') deleteFill(+key.slice(1));
    }
    for (const key of selection) if (key[0] === 'a') deleteAtom(+key.slice(1));
    selection.clear();
    changed();
    showToast('切り取りました（⌘V で貼り付け）');
  } else showToast('コピーしました（⌘V で貼り付け。PowerPoint などには画像として貼れます）');
  return true;
}
function shiftPoints(o, dx, dy) {
  if (typeof o.x === 'number' && typeof o.y === 'number') { o.x += dx; o.y += dy; }
  for (const k in o) {
    const v = o[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.x === 'number' && typeof v.y === 'number') { v.x += dx; v.y += dy; }
    if (Array.isArray(v)) for (const q of v) if (q && typeof q === 'object' && typeof q.x === 'number' && typeof q.y === 'number') { q.x += dx; q.y += dy; }
  }
}
function pasteClip(data) {
  if (!data || !data.mol) return;
  const src = JSON.parse(JSON.stringify(data.mol));
  pasteCount++;
  const off = style.bondLength * 0.8 * pasteCount;
  commit();
  const idMap = new Map();
  for (const a of src.atoms || []) { const nid = nextId++; idMap.set(a.id, nid); a.id = nid; }
  for (const b of src.bonds || []) { b.id = nextId++; b.a = idMap.get(b.a); b.b = idMap.get(b.b); }
  for (const f of src.fills || []) { f.id = nextId++; f.atoms = f.atoms.map(id => idMap.get(id)); }
  for (const key of ['arrows', 'texts', 'brackets', 'shapes']) for (const o of src[key] || []) o.id = nextId++;
  for (const key of ['atoms', 'arrows', 'texts', 'brackets', 'shapes']) for (const o of src[key] || []) shiftPoints(o, off, off);
  const sel = new Set();
  const add = (key, ch) => { for (const o of src[key] || []) { mol[key].push(o); if (ch) sel.add(ch + o.id); } };
  add('atoms', 'a'); add('bonds', 'b'); add('arrows', 'w'); add('texts', 't'); add('brackets', 'k'); add('shapes', 'e'); add('fills', 'f');
  setTool({ kind: 'select' });
  selection = sel;
  changed();
}
function pasteSoon() {
  pasteHandled = false;
  // ブラウザの paste イベント（別のタブでコピーしたもの）を少し待ち、来なければ手元のコピーを貼る
  setTimeout(() => { if (!pasteHandled && clip && !editing) pasteClip(clip); }, 80);
}
document.addEventListener('paste', e => {
  const t = e.target;
  if (editing || (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)))) return;
  const txt = e.clipboardData && e.clipboardData.getData('text/plain');
  if (!txt || txt.indexOf(CLIP_MARK) < 0) return;
  try {
    const data = JSON.parse(txt);
    if (data.mark !== CLIP_MARK) return;
    e.preventDefault();
    pasteHandled = true;
    if (!clip || JSON.stringify(clip) !== txt) { clip = data; pasteCount = 0; }
    pasteClip(clip);
  } catch (err) { /* 構造ではない文字 */ }
});

document.getElementById('clean-btn').addEventListener('click', cleanStructure);

// =========================================================
// マイテンプレート: 選んだ構造やファイルを登録して、何度でも置ける（このブラウザに保存）
// =========================================================
const TPL_KEY = 'chem-user-templates';
function userTemplates() {
  try { return JSON.parse(localStorage.getItem(TPL_KEY)) || []; } catch (e) { return []; }
}
function saveUserTemplates(list) {
  try { localStorage.setItem(TPL_KEY, JSON.stringify(list)); return true; }
  catch (e) { showToast('保存できませんでした（ブラウザの保存領域がいっぱいです）'); return false; }
}
// 構造の中心が (0,0) になるように動かし、結合の長さを標準（14.4 pt）にそろえた単位で記録する
function normalizeTemplate(sub) {
  const pts = [];
  for (const a of sub.atoms) pts.push(a);
  for (const key of ['texts', 'shapes']) for (const o of sub[key] || []) if (typeof o.x === 'number') pts.push(o);
  if (!pts.length) return null;
  const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (const key of ['atoms', 'arrows', 'texts', 'brackets', 'shapes']) for (const o of sub[key] || []) shiftPoints(o, -cx, -cy);
  return { atoms: [], bonds: [], arrows: [], texts: [], brackets: [], shapes: [], fills: [], ...sub };
}
function formulaName(sub) {
  const cnt = {};
  for (const a of sub.atoms) { const e = a.el || 'C'; cnt[e] = (cnt[e] || 0) + 1; }
  const keys = Object.keys(cnt).sort((a, b) => (a === 'C' ? -1 : b === 'C' ? 1 : a.localeCompare(b)));
  return keys.map(k => k + (cnt[k] > 1 ? cnt[k] : '')).join('') || '構造';
}
function addUserTemplate(sub, name) {
  const m = normalizeTemplate(JSON.parse(JSON.stringify(sub)));
  if (!m) { showToast('登録できるものがありません'); return; }
  const list = userTemplates();
  list.push({ name: name || formulaName(m), mol: m, bondLength: style.bondLength });
  if (saveUserTemplates(list)) {
    showToast(`「${list[list.length - 1].name}」をマイテンプレートに登録しました（☆ ボタンから置けます）`);
    renderTplMenu();
  }
}
function placeUserTemplate(t, p, noCommit) {
  const src = JSON.parse(JSON.stringify(t.mol));
  if (!noCommit) commit();
  const idMap = new Map();
  for (const a of src.atoms || []) { const nid = nextId++; idMap.set(a.id, nid); a.id = nid; }
  for (const b of src.bonds || []) { b.id = nextId++; b.a = idMap.get(b.a); b.b = idMap.get(b.b); }
  for (const f of src.fills || []) { f.id = nextId++; f.atoms = f.atoms.map(id => idMap.get(id)); }
  for (const key of ['arrows', 'texts', 'brackets', 'shapes']) for (const o of src[key] || []) o.id = nextId++;
  for (const key of ['atoms', 'arrows', 'texts', 'brackets', 'shapes']) for (const o of src[key] || []) shiftPoints(o, p.x, p.y);
  for (const key of ['atoms', 'bonds', 'arrows', 'texts', 'brackets', 'shapes']) for (const o of src[key] || []) mol[key].push(o);
  // 塗りは後ろに敷く（もとの重なり順を保つ）
  for (const f of src.fills || []) { if (f.layer === 'front') mol.fills.push(f); else mol.fills.unshift(f); }
  if (!noCommit) changed();
}
let tplMenu = null;
const tplBtn = document.getElementById('mytpl-btn');
function renderTplMenu() {
  if (!tplMenu) return;
  const list = userTemplates();
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  tplMenu.innerHTML = `
    <div class="tpl-head">マイテンプレート</div>
    <div class="tpl-add"><input id="tpl-name" type="text" placeholder="名前（空なら分子式）"><button id="tpl-save" title="選択ツールで選んだもの（選んでいなければ全部）を登録">選んだものを登録</button></div>
    <button id="tpl-from-file" class="tpl-wide" title="ChemDraw ファイル（.cdx / .cdxml）の図をそのまま登録">ファイルから登録…</button>
    <div class="tpl-list">${list.length ? list.map((t, i) => `<div class="tpl-item${tool.kind === 'usertpl' && tool.idx === i ? ' active' : ''}" data-i="${i}"><span class="tpl-name" title="クリックしてから描画エリアをクリックすると置けます">${esc(t.name)}</span><span class="tpl-n">${t.mol.atoms.length} 原子</span><button class="tpl-ren" data-ren="${i}" title="名前を変える">✎</button><button class="tpl-del" data-del="${i}" title="このテンプレートを削除">×</button></div>`).join('') : '<div class="tpl-empty">まだありません。構造を選んで「選んだものを登録」を押すか、ファイルから登録してください。</div>'}</div>
    <div class="tpl-hint">このブラウザに保存されます</div>`;
  const nameInp = tplMenu.querySelector('#tpl-name');
  nameInp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') tplMenu.querySelector('#tpl-save').click(); });
  tplMenu.querySelector('#tpl-save').addEventListener('click', () => {
    let sub = selectedSubset();
    if (!sub) sub = mol.atoms.length || mol.texts.length || mol.shapes.length || mol.arrows.length ? JSON.parse(JSON.stringify({ ...mol, atoms: mol.atoms, bonds: mol.bonds })) : null;
    if (!sub) { showToast('登録するものがありません（構造を描くか、ファイルを開いてください）'); return; }
    delete sub.font;
    addUserTemplate(sub, nameInp.value.trim());
  });
  tplMenu.querySelector('#tpl-from-file').addEventListener('click', () => document.getElementById('tpl-file-input').click());
  for (const it of tplMenu.querySelectorAll('.tpl-item')) it.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    setTool({ kind: 'usertpl', idx: +it.dataset.i });
    closeTplMenu();
    showToast(`「${userTemplates()[+it.dataset.i].name}」: 描画エリアをクリックすると置けます`);
    render();
  });
  for (const b of tplMenu.querySelectorAll('[data-del]')) b.addEventListener('click', () => {
    const l = userTemplates(), i = +b.dataset.del;
    const [gone] = l.splice(i, 1);
    if (tool.kind === 'usertpl') setTool({ kind: 'select' });
    saveUserTemplates(l); renderTplMenu();
    showToast(`「${gone.name}」を削除しました`);
  });
  for (const b of tplMenu.querySelectorAll('[data-ren]')) b.addEventListener('click', () => {
    const it = b.closest('.tpl-item'), i = +b.dataset.ren, span = it.querySelector('.tpl-name');
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = userTemplates()[i].name; inp.className = 'tpl-rename';
    span.replaceWith(inp); inp.focus(); inp.select();
    const done = ok => { const l = userTemplates(); if (ok && inp.value.trim()) { l[i].name = inp.value.trim(); saveUserTemplates(l); } renderTplMenu(); };
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true));
  });
}
function closeTplMenu() { if (tplMenu) tplMenu.hidden = true; }
tplBtn.addEventListener('click', e => {
  e.stopPropagation();
  if (!tplMenu) {
    tplMenu = document.createElement('div');
    tplMenu.className = 'tpl-menu';
    document.body.appendChild(tplMenu);
    tplMenu.addEventListener('pointerdown', e2 => e2.stopPropagation());
  }
  if (!tplMenu.hidden && tplMenu.dataset.open) { tplMenu.hidden = true; delete tplMenu.dataset.open; return; }
  renderTplMenu();
  tplMenu.hidden = false; tplMenu.dataset.open = '1';
  const r = tplBtn.getBoundingClientRect();
  const w = tplMenu.offsetWidth || 300;
  tplMenu.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, r.left)) + 'px';
  tplMenu.style.top = (r.bottom + 6) + 'px';
});
document.addEventListener('pointerdown', () => { if (tplMenu && !tplMenu.hidden) { tplMenu.hidden = true; delete tplMenu.dataset.open; } });
document.getElementById('tpl-file-input').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const { mol: loaded } = CDX.load(await file.arrayBuffer(), file.name);
    if (!loaded.atoms.length && !loaded.texts.length && !loaded.shapes.length) { showToast('このファイルには登録できる図がありませんでした'); return; }
    addUserTemplate(loaded, file.name.replace(/\.[^.]+$/, ''));
  } catch (err) { showToast('読み込めませんでした: ' + err.message); }
});


// =========================================================
// 見やすい向き: 立体的な分子（正二十面体のかごなど）を、原子どうし・原子と線が重ならない向きに自動で回す
// 平らに描かれた B12 のかごは、つながり方から正二十面体の立体座標を作り直してから探す
// =========================================================
function rebuildFlatCages(ids) {
  const set = new Set(ids);
  const nb = id => bondsOf(id).map(b => otherEnd(b, id)).filter(v => set.has(v));
  const used = new Set();
  // 正二十面体の頂点（edge = 1）と隣どうし
  const V = ICOSA.V;   // 辺の長さ 1
  const VA = V.map(() => []);
  for (const [i, j] of ICOSA.E) { VA[i].push(j); VA[j].push(i); }
  let rebuilt = 0;
  const cages = [];
  for (const id of ids) {
    if (used.has(id)) continue;
    // 5 本の結合でかごの仲間とつながる原子のまとまり（12 個）を探す
    const cage = new Set([id]), st = [id];
    const deg5 = x => nb(x).filter(y => nb(y).length >= 5).length >= 5;
    if (!deg5(id)) continue;
    while (st.length) { const u = st.pop(); for (const v of nb(u)) if (!cage.has(v) && deg5(v)) { cage.add(v); st.push(v); } }
    if (cage.size !== 12) continue;
    const C = [...cage];
    C.forEach(x => used.add(x));
    const cn = x => nb(x).filter(y => cage.has(y));
    if (C.some(x => cn(x).length !== 5)) continue;
    const pts = C.map(atomById);
    const zs = pts.map(a => a.z || 0);
    const exo = [];
    for (const x of C) for (const y of nb(x)) if (!cage.has(y)) exo.push([x, y]);
    cages.push({ atoms: C, exo });
    if (Math.max(...zs) - Math.min(...zs) > style.bondLength * 0.5) continue;   // もう立体の座標がある
    // 対応づけ: C[0] → 頂点 0、その 5 つの隣を輪の順に → 頂点 1..5
    const map = new Map([[C[0], 0]]);
    const ring = [cn(C[0])[0]];
    while (ring.length < 5) { const last = ring[ring.length - 1]; const nx = cn(last).find(y => cn(C[0]).includes(y) && !ring.includes(y)); if (nx == null) break; ring.push(nx); }
    if (ring.length < 5) continue;
    ring.forEach((x, k) => map.set(x, 1 + k));
    let guard = 0;
    while (map.size < 12 && guard++ < 20) {
      for (const x of C) {
        if (map.has(x)) continue;
        const mv = cn(x).filter(y => map.has(y)).map(y => map.get(y));
        if (mv.length < 2) continue;
        const cand = VA.map((_, vi) => vi).filter(vi => ![...map.values()].includes(vi) && mv.every(m => VA[vi].includes(m)));
        if (cand.length === 1) map.set(x, cand[0]);
      }
    }
    if (map.size < 12) continue;
    const L = style.bondLength;
    const cx = pts.reduce((t, a) => t + a.x, 0) / 12, cy = pts.reduce((t, a) => t + a.y, 0) / 12;
    for (const x of C) { const v = V[map.get(x)], a = atomById(x); a.x = cx + v[0] * L; a.y = cy - v[2] * L; a.z = v[1] * L; }
    // かごの外の原子（Br など）は、中心から外向きに
    for (const x of C) {
      const a = atomById(x);
      const dx = a.x - cx, dy = a.y - cy, dz = a.z, n = Math.hypot(dx, dy, dz) || 1;
      for (const y of nb(x)) {
        if (cage.has(y)) continue;
        const e = atomById(y);
        const nx = a.x + dx / n * L * 1.1, ny = a.y + dy / n * L * 1.1, nz = a.z + dz / n * L * 1.1;
        // その先につながる原子もいっしょに動かす
        const sub = [y], seen = new Set([x, y]);
        for (let k = 0; k < sub.length; k++) for (const w of bondsOf(sub[k]).map(b => otherEnd(b, sub[k]))) if (!seen.has(w) && !cage.has(w)) { seen.add(w); sub.push(w); }
        const ddx = nx - e.x, ddy = ny - e.y, ddz = nz - (e.z || 0);
        for (const w of sub) { const q = atomById(w); q.x += ddx; q.y += ddy; q.z = (q.z || 0) + ddz; }
      }
    }
    rebuilt++;
  }
  return { rebuilt, cages };
}
function bestView() {
  let ids = [...selectedAtomIds()];
  if (!ids.length) ids = mol.atoms.map(a => a.id);
  if (ids.length < 3) { showToast('回したい分子を選んでください'); return; }
  commit();
  const { rebuilt, cages } = rebuildFlatCages(ids);
  const atoms = ids.map(atomById);
  const n = atoms.length, L = style.bondLength;
  const idx = new Map(ids.map((id, i) => [id, i]));
  const c = { x: atoms.reduce((t, a) => t + a.x, 0) / n, y: atoms.reduce((t, a) => t + a.y, 0) / n, z: atoms.reduce((t, a) => t + (a.z || 0), 0) / n };
  let P = atoms.map(a => [a.x - c.x, a.y - c.y, (a.z || 0) - c.z]);
  if (Math.max(...P.map(p => Math.abs(p[2]))) < L * 0.2) { undoStack.pop(); showToast('奥行きのない分子です（3D 回転や立体の座標がある分子で使えます）'); return; }
  // かごがあるときは、かごの辺を標準の 1.3 倍にそろえる（原子記号が入るすき間を作る）
  const cageSet = new Set(), exoOf = new Map();   // exo 原子 → かごの原子
  for (const cg of cages) {
    cg.atoms.forEach(x => cageSet.add(idx.get(x)));
    for (const [x, y] of cg.exo) if (idx.has(y) && bondsOf(y).length === 1) exoOf.set(idx.get(y), idx.get(x));
  }
  if (cages.length) {
    const cb = mol.bonds.filter(b => cageSet.has(idx.get(b.a)) && cageSet.has(idx.get(b.b)));
    const e = cb.reduce((t, b) => { const p = P[idx.get(b.a)], q = P[idx.get(b.b)]; return t + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }, 0) / cb.length;
    const f = L * 2.2 / e;
    P = P.map(p => p.map(t => t * f));
  }
  const bl = mol.bonds.filter(b => idx.has(b.a) && idx.has(b.b)).map(b => [idx.get(b.a), idx.get(b.b)]);
  const segD = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1; let t = ((px - ax) * dx + (py - ay) * dy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  // かごの外の原子（Br など）は、紙の上で中心から放射状に、同じ長さで描く（奥の原子の Br も隠れない）
  const exoLen = L * 1.35;
  const layout = (d, u, v, tweak) => {
    const Q = P.map(p => [p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2], -(p[0] * d[0] + p[1] * d[1] + p[2] * d[2])]);
    let cen = 0;
    if (exoOf.size) {
      const cc = [...cageSet], mx = cc.reduce((t, i) => t + Q[i][0], 0) / cc.length, my = cc.reduce((t, i) => t + Q[i][1], 0) / cc.length;
      cen = Infinity;
      // 放射の向きを求め、近すぎる向きどうしは少しずつ開いて、外の原子どうしが重ならないようにする
      const list = [...exoOf].map(([e, b]) => { const dx = Q[b][0] - mx, dy = Q[b][1] - my; cen = Math.min(cen, Math.hypot(dx, dy)); return { e, b, t: Math.atan2(dy, dx) }; });
      list.sort((p, q) => p.t - q.t);
      const m = list.length, gap = 2 * Math.PI / m * 0.8;
      for (let it = 0; it < 60 && m > 1; it++) {
        let moved = false;
        for (let i = 0; i < m; i++) {
          const p = list[i], q = list[(i + 1) % m];
          let d = q.t - p.t; if (i === m - 1) d += 2 * Math.PI;
          if (d < gap) { const s2 = (gap - d) / 2; p.t -= s2; q.t += s2; moved = true; }
        }
        if (!moved) break;
      }
      // 外の原子は、かごの輪郭より外に出す（手前の内側の原子の Br がかごに重ならない）
      const Rc = Math.max(...cc.map(i => Math.hypot(Q[i][0] - mx, Q[i][1] - my)));
      for (const { e, b, t } of list) {
        const ux = Math.cos(t), uy = Math.sin(t);
        const bx = Q[b][0] - mx, by = Q[b][1] - my;
        // 原子 b から向き t に進んで、中心からの距離が Rc + 0.75·exoLen になる点（短すぎるときは exoLen）
        const R = Rc + exoLen * 0.75, pb = bx * ux + by * uy, q = bx * bx + by * by;
        const sLen = Math.max(exoLen, -pb + Math.sqrt(Math.max(0, pb * pb - q + R * R)));
        Q[e][0] = Q[b][0] + ux * sLen; Q[e][1] = Q[b][1] + uy * sLen;
      }
      // 結合の線が他の原子記号をかすめるときは、向きを少しだけずらす
      if (tweak) for (const it of list) {
        const { e, b } = it, bx = Q[b][0] - mx, by = Q[b][1] - my, q = bx * bx + by * by;
        const R = Rc + exoLen * 0.75;
        let bestC = -Infinity, bestP = null;
        for (let o = -0.35; o <= 0.351; o += 0.05) {
          const t = it.t + o, ux = Math.cos(t), uy = Math.sin(t), pb = bx * ux + by * uy;
          const sLen = Math.max(exoLen, -pb + Math.sqrt(Math.max(0, pb * pb - q + R * R)));
          const ex = Q[b][0] + ux * sLen, ey = Q[b][1] + uy * sLen;
          let cl = Infinity;
          for (let i = 0; i < Q.length; i++) {
            if (i === e || i === b) continue;
            cl = Math.min(cl, segD(Q[i][0] / 1.5, Q[i][1], Q[b][0] / 1.5, Q[b][1], ex / 1.5, ey) * 1.4, Math.hypot((Q[i][0] - ex) / 1.5, Q[i][1] - ey));
          }
          cl = Math.min(cl, style.fontSize * 1.2) - Math.abs(o) * 2;
          if (cl > bestC) { bestC = cl; bestP = [ex, ey]; }
        }
        Q[e][0] = bestP[0]; Q[e][1] = bestP[1];
      }
    }
    return { Q, cen };
  };
  const scoreOf = Q => {
    let m1 = Infinity;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const dd = Math.hypot((Q[i][0] - Q[j][0]) / 1.5, Q[i][1] - Q[j][1]); if (dd < m1) m1 = dd; }
    let m2 = Infinity;
    for (let i = 0; i < n; i++) for (const [a, b] of bl) { if (a === i || b === i) continue; const dd = segD(Q[i][0] / 1.5, Q[i][1], Q[a][0] / 1.5, Q[a][1], Q[b][0] / 1.5, Q[b][1]); if (dd < m2) m2 = dd; }
    return { m1, m2 };
  };
  let best = null;
  const N = 1600;
  for (let k = 0; k < N; k++) {
    const zz = 1 - (k + 0.5) / N, r = Math.sqrt(1 - zz * zz), th = k * 2.399963;
    if (zz < 0) break;   // 反対側からの眺めは鏡に映した形なので半球だけでよい
    const d = [r * Math.cos(th), r * Math.sin(th), zz];
    let u = Math.abs(d[2]) < 0.9 ? [-d[1], d[0], 0] : [0, -d[2], d[1]];
    const un = Math.hypot(...u); u = u.map(t => t / un);
    const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const { Q, cen } = layout(d, u, v);
    const { m1, m2 } = scoreOf(Q);
    let score = Math.min(m1, m2 * 2.2) + 0.1 * (m1 + m2);
    if (exoOf.size) score = Math.min(score, cen * 1.2);   // 中心に重なるかごの原子があると、放射の向きが決まらない
    if (!best || score > best.score) best = { score, d, u, v };
  }
  let { Q } = layout(best.d, best.u, best.v, false);
  // 画面の中で回して、左右対称に近い向きに（いちばん外の原子を真上に）
  const cx0 = Q.reduce((t, q) => t + q[0], 0) / n, cy0 = Q.reduce((t, q) => t + q[1], 0) / n;
  let bestT = 0, bestSym = Infinity;
  for (let s = 0; s < 360; s += 1) {
    const t = s * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
    const R2 = Q.map(([x, y]) => [(x - cx0) * ct - (y - cy0) * st, (x - cx0) * st + (y - cy0) * ct]);
    // 左右の鏡像との食い違い（それぞれの点に最も近い鏡像の点までの距離の和）
    let sym = 0;
    for (const [x, y] of R2) { let m = Infinity; for (const [x2, y2] of R2) m = Math.min(m, Math.hypot(x + x2, y - y2)); sym += m; }
    // 同じくらいなら、いちばん上に原子が来る向き
    const top = Math.min(...R2.map(q => q[1]));
    const val = sym - 0.02 * Math.abs(top);
    if (val < bestSym) { bestSym = val; bestT = t; }
  }
  const ct = Math.cos(bestT), st = Math.sin(bestT);
  Q = Q.map(([x, y, z]) => [(x - cx0) * ct - (y - cy0) * st, (x - cx0) * st + (y - cy0) * ct, z]);
  // 原子記号が重なるなら少しだけ広げる（最大 1.6 倍）
  let mn = Infinity;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) mn = Math.min(mn, Math.hypot(Q[i][0] - Q[j][0], Q[i][1] - Q[j][1]));
  const need = style.fontSize * 1.35, k = mn < need ? Math.min(1.6, need / mn) : 1;
  atoms.forEach((a, i) => { a.x = c.x + Q[i][0] * k; a.y = c.y + Q[i][1] * k; a.z = c.z + Q[i][2] * k; });
  // 奥の結合は灰色の細線、手前の結合は太線にして立体感を出す
  const zs = atoms.map(a => a.z), span = Math.max(...zs) - Math.min(...zs) || 1;
  for (const b of mol.bonds) {
    if (!idx.has(b.a) || !idx.has(b.b)) continue;
    const z = (atomById(b.a).z + atomById(b.b).z) / 2 - c.z;
    delete b.depth; if (b.stereo === 'bold') delete b.stereo; if (b.color === '#999999') delete b.color;
    if (b.order > 1) continue;
    if (z < -span * 0.08) { b.depth = -1; b.color = '#999999'; }
    else if (z > span * 0.08) { b.depth = 1; b.stereo = 'bold'; }
  }
  changed();
  showToast((rebuilt ? '正二十面体の立体の形を作り直して、' : '') + '原子が重ならない向きに回しました（⌘Z で元に戻せます）');
}
document.getElementById('bestview-btn').addEventListener('click', bestView);

// 万一ページがずれても、ツールバーが見える位置に戻す
for (const t of [window, document.querySelector('main')]) t.addEventListener('scroll', () => { if (t === window ? window.scrollY || window.scrollX : t.scrollTop || t.scrollLeft) { if (t === window) window.scrollTo(0, 0); else { t.scrollTop = 0; t.scrollLeft = 0; } } });

// 背景のマス目（画面に見えるだけで、保存・書き出しには入らない）
let gridOn = localStorage.getItem('chem-grid') === '1';
function updateGrid() {
  const btn = document.getElementById('grid-btn');
  if (btn) btn.classList.toggle('active', gridOn);
  if (!gridOn) { svg.style.backgroundImage = ''; return; }
  const k = scale(), minor = style.bondLength * k, major = minor * 5;
  svg.style.backgroundImage = [
    'linear-gradient(to right, rgba(90,120,170,.28) 1px, transparent 1px)',
    'linear-gradient(to bottom, rgba(90,120,170,.28) 1px, transparent 1px)',
    'linear-gradient(to right, rgba(90,120,170,.12) 1px, transparent 1px)',
    'linear-gradient(to bottom, rgba(90,120,170,.12) 1px, transparent 1px)',
  ].join(',');
  svg.style.backgroundSize = `${major}px ${major}px, ${major}px ${major}px, ${minor}px ${minor}px, ${minor}px ${minor}px`;
  const pos = `${view.ox}px ${view.oy}px`;
  svg.style.backgroundPosition = [pos, pos, pos, pos].join(',');
}
document.getElementById('grid-btn').addEventListener('click', () => {
  gridOn = !gridOn;
  localStorage.setItem('chem-grid', gridOn ? '1' : '0');
  updateGrid();
});

// ダウンロードのメニュー
const dlBtn = document.getElementById('download-btn'), dlMenu = document.getElementById('download-menu');
dlBtn.addEventListener('click', e => { e.stopPropagation(); dlMenu.hidden = !dlMenu.hidden; if (!dlMenu.hidden) window.placeMenu(dlMenu, dlBtn); });
document.addEventListener('pointerdown', e => { if (!dlMenu.hidden && !dlMenu.contains(e.target) && e.target !== dlBtn) dlMenu.hidden = true; });
for (const b of dlMenu.querySelectorAll('[data-format]')) {
  b.addEventListener('click', () => {
    dlMenu.hidden = true;
    const f = b.dataset.format;
    if (f === 'cdx') saveCdx();
    else ExportImg.run(f, +document.getElementById('dl-dpi').value);
  });
}
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveCdx(); }
});

// =========================================================
// テキストツールで原子をクリック → 原子記号を入力（ChemDraw と同じ）
// 「OH」「NH2」は O, N として扱い、H は自動で付く。「OMe」「Ph」などはそのまま略号として表示
// =========================================================
const ELEMENT_SET = new Set(PeriodicTable.symbols);
function parseAtomLabel(str) {
  str = str.replace(/\s+/g, '');
  if (!str) return null;
  const m = str.match(/^(H\d*)?([A-Z][a-z]?)(H\d*)?$/);
  if (m && ELEMENT_SET.has(m[2]) && !(m[1] && m[3])) return m[2];
  return str; // 略号
}
let labelInput = null;
function startAtomLabelEdit(atom) {
  if (!atom) return;
  if (labelInput) { if (labelInput.bar) labelInput.bar.remove(); labelInput.remove(); }
  const k = scale();
  const r = svg.getBoundingClientRect(), mr = svg.parentElement.getBoundingClientRect();
  // 上付き・下付きを使えるよう、ふつうの入力欄ではなく書式付きの入力欄にする
  const inp = document.createElement('div');
  inp.className = 'atom-label-input';
  inp.contentEditable = 'true';
  inp.spellcheck = false;
  if (atom.runs && atom.runsEl === atom.el) inp.innerHTML = runsToHtml(atom.runs.map(r => ({ t: r.t, v: r.v })));
  else inp.textContent = isLabeled(atom) ? atom.el : '';
  inp.style.fontSize = Math.max(12, style.fontSize * k) + 'px';
  inp.style.left = (r.left - mr.left + view.ox + atom.x * k - 4) + 'px';
  inp.style.top = (r.top - mr.top + view.oy + atom.y * k - style.fontSize * k * 0.8) + 'px';
  svg.parentElement.appendChild(inp);
  labelInput = inp;
  inp.dataset.atom = atom.id;
  // 原子のラベル用の小さなバー（太字・斜体・文字色）
  const bar = document.createElement('div');
  bar.className = 'text-bar atom-label-bar';
  bar.innerHTML = '<button data-ascript="sup" title="選んだ文字を上付きに（もう一度押すと元に戻る）">x<sup>2</sup> 上付き</button><button data-ascript="sub" title="選んだ文字を下付きに（もう一度押すと元に戻る）">x<sub>2</sub> 下付き</button><button data-afmt="bold" title="太字"><b>B</b> 太字</button><button data-afmt="italic" title="斜体"><i style="font-family:Georgia,serif">I</i> 斜体</button>'
    + '<button class="text-color-btn" data-acolor="1" title="ラベルの色（パレットから選ぶ。上の色ボタンでも変えられます）"><span>A</span> 文字色</button>';
  bar.style.left = inp.style.left;
  bar.style.top = (parseFloat(inp.style.top) - 40) + 'px';
  svg.parentElement.appendChild(bar);
  inp.bar = bar;
  const syncBar = () => {
    const a = atomById(atom.id);
    if (!a) return;
    bar.querySelector('[data-afmt=bold]').classList.toggle('active', !!a.bold);
    bar.querySelector('[data-afmt=italic]').classList.toggle('active', !!a.italic);
  };
  syncBar();
  for (const b of bar.querySelectorAll('[data-ascript]')) {
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => {
      inp.focus();
      document.execCommand('styleWithCSS', false, false);
      document.execCommand(b.dataset.ascript === 'sup' ? 'superscript' : 'subscript');
    });
  }
  for (const b of bar.querySelectorAll('[data-afmt]')) {
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => {
      const a = atomById(atom.id);
      if (!a) return;
      commit();
      const k2 = b.dataset.afmt;
      if (a[k2]) delete a[k2]; else a[k2] = true;
      changed();
      syncBar();
      inp.focus();
    });
  }
  const colBtn = bar.querySelector('[data-acolor]');
  colBtn.addEventListener('mousedown', e => e.preventDefault());
  colBtn.addEventListener('click', () => {
    const a = atomById(atom.id);
    ColorPalette.open(colBtn, (a && a.color) || '#000000', (c, preview) => { if (!preview) inp.setLabelColor(c); });
  });
  inp.setLabelColor = color => {
    const a = atomById(atom.id);
    if (!a) return;
    commit();
    if (color.toLowerCase() === '#000000') delete a.color; else a.color = color;
    changed();
    syncBar();
    inp.focus();
  };
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    const runs = htmlToRuns(inp).map(r => ({ t: r.t.replace(/\n/g, ''), v: r.v })).filter(r => r.t);
    bar.remove();
    inp.remove();
    labelInput = null;
    if (!ok) return;
    // 元素は上付き以外の文字から決める（Pt + 上付き II → Pt、N + H + 下付き 2 → N）
    const scripted = runs.some(r => r.v !== 'n');
    const el = parseAtomLabel(runs.filter(r => !scripted || r.v !== 'sup').map(r => r.t).join(''));
    const a = atomById(atom.id);
    if (!a) return;
    const newEl = el || 'C';
    const oldRuns = a.runs && a.runsEl === a.el ? JSON.stringify(a.runs) : '';
    const newRuns = scripted ? JSON.stringify(runs) : '';
    if (newEl === a.el && oldRuns === newRuns) return;
    commit();
    a.el = newEl;
    if (scripted) { a.runs = runs; a.runsEl = newEl; } else { delete a.runs; delete a.runsEl; }
    changed();
  };
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  // バーの色を選んでいる間は閉じない
  inp.addEventListener('blur', () => setTimeout(() => {
    const ae = document.activeElement;
    if (ae && (bar.contains(ae) || ae.id === 'color-input' || ColorPalette.contains(ae))) {
      // パレットの「その他の色」から戻ったら閉じられるように
      ae.addEventListener('blur', () => setTimeout(() => { const b = document.activeElement; if (b !== inp && !bar.contains(b) && !ColorPalette.contains(b)) finish(true); }, 150), { once: true });
      return;
    }
    finish(true);
  }, 150));
  setTimeout(() => {
    inp.focus();
    const sel = window.getSelection();
    sel.selectAllChildren(inp);
  }, 0);
}

// =========================================================
// 原子を 1 つ選んだとき: 結合の長さ（%）と角度（°）を数値で決めるパネル
// =========================================================
let bondPanel = null, bondPanelState = null;
// 選んだものを角度を指定して回す小さなパネル（選択枠の右上）
let rotatePanel = null;
function rotateSelectionBy(deg) {
  const pts = selectedPoints();
  if (pts.length < 2 || !deg) return;
  const cx = pts.reduce((t, a) => t + a.x, 0) / pts.length, cy = pts.reduce((t, a) => t + a.y, 0) / pts.length;
  const a = -deg * Math.PI / 180;   // 画面は下向きが +y なので、反時計回りを + にするため符号を反転
  const c = Math.cos(a), si = Math.sin(a);
  commit();
  for (const q of pts) { const dx = q.x - cx, dy = q.y - cy; q.x = cx + dx * c - dy * si; q.y = cy + dx * si + dy * c; }
  changed();
}
function updateRotatePanel() {
  if (!selBox || drag || editing || tool.kind !== 'select') { if (rotatePanel) rotatePanel.hidden = true; return; }
  if (!rotatePanel) {
    rotatePanel = document.createElement('div');
    rotatePanel.className = 'bond-panel rotate-panel';
    rotatePanel.innerHTML = `
      <div class="bp-row"><span>回転</span><input id="rp-deg" type="number" step="1" value="90"> °<button id="rp-go" title="入れた角度だけ回す（＋は反時計回り、−は時計回り）">回す</button></div>
      <div class="bp-row"><span></span><button data-rp="90" title="反時計回りに 90°">↺ 90°</button><button data-rp="-90" title="時計回りに 90°">↻ 90°</button><button data-rp="180">180°</button></div>
      <div class="bp-hint">＋は反時計回り、−は時計回り</div>`;
    svg.parentElement.appendChild(rotatePanel);
    rotatePanel.addEventListener('pointerdown', e => e.stopPropagation());
    const inp = rotatePanel.querySelector('#rp-deg');
    const go = () => { const v = parseFloat(inp.value); if (isFinite(v)) rotateSelectionBy(v); };
    rotatePanel.querySelector('#rp-go').addEventListener('click', go);
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); go(); } if (e.key === 'Escape') inp.blur(); });
    for (const b of rotatePanel.querySelectorAll('[data-rp]')) b.addEventListener('click', () => rotateSelectionBy(+b.dataset.rp));
  }
  rotatePanel.hidden = false;
  const k = scale(), r = svg.getBoundingClientRect(), mr = svg.parentElement.getBoundingClientRect();
  let left = r.left - mr.left + view.ox + selBox.x1 * k + 14;
  const w = rotatePanel.offsetWidth || 230;
  if (left + w > mr.width - 4) left = Math.max(4, r.left - mr.left + view.ox + selBox.x0 * k - w - 14);
  rotatePanel.style.left = left + 'px';
  rotatePanel.style.top = Math.max(4, r.top - mr.top + view.oy + selBox.y0 * k) + 'px';
}
// 矢印をクリック（選択）したら、その場で太さを選べる小さなパネル
let arrowPanel = null;
const ARROW_WIDTHS = [[1, '標準'], [1.5, '1.5 倍'], [2, '2 倍'], [3, '3 倍']];
function updateArrowPanel() {
  const keys = [...selection];
  const arrows = keys.length && keys.every(k => k[0] === 'w') ? keys.map(k => arrowById(+k.slice(1))).filter(Boolean) : [];
  if (!arrows.length || drag || editing) { if (arrowPanel) arrowPanel.hidden = true; return; }
  if (!arrowPanel) {
    arrowPanel = document.createElement('div');
    arrowPanel.className = 'bond-panel arrow-panel';
    arrowPanel.innerHTML = '<div class="bp-row"><span>矢印の太さ</span>' +
      ARROW_WIDTHS.map(([f, n]) => `<button data-apw="${f}" title="矢印の太さ: ${n}">${n}</button>`).join('') + '</div>';
    svg.parentElement.appendChild(arrowPanel);
    arrowPanel.addEventListener('pointerdown', e => e.stopPropagation());
    for (const b of arrowPanel.querySelectorAll('[data-apw]')) b.addEventListener('click', () => {
      const f = +b.dataset.apw;
      const sel = [...selection].filter(k => k[0] === 'w').map(k => arrowById(+k.slice(1))).filter(Boolean);
      if (!sel.length) return;
      commit();
      for (const ar of sel) { if (f === 1) delete ar.w; else ar.w = f; }
      changed();
    });
  }
  arrowPanel.hidden = false;
  const cur = arrows[0].w || 1;
  for (const b of arrowPanel.querySelectorAll('[data-apw]')) b.classList.toggle('active', +b.dataset.apw === cur && arrows.every(a => (a.w || 1) === cur));
  let maxY = -Infinity, sx = 0;
  for (const ar of arrows) for (const q of [ar.p1, ar.p2]) { if (q.y > maxY) maxY = q.y; }
  for (const ar of arrows) sx += (ar.p1.x + ar.p2.x) / 2;
  sx /= arrows.length;
  const k = scale(), r = svg.getBoundingClientRect(), mr = svg.parentElement.getBoundingClientRect();
  arrowPanel.style.left = Math.max(4, r.left - mr.left + view.ox + sx * k - 130) + 'px';
  arrowPanel.style.top = (r.top - mr.top + view.oy + maxY * k + 22) + 'px';
}
function updateBondPanel() {
  const keys = [...selection];
  const atom = keys.length === 1 && keys[0][0] === 'a' ? atomById(+keys[0].slice(1)) : null;
  const nbs = atom ? bondsOf(atom.id).map(b => atomById(otherEnd(b, atom.id))).filter(Boolean) : [];
  if (!atom || !nbs.length || tool.kind !== 'select' || drag || editing) {
    if (bondPanel) bondPanel.hidden = true;
    bondPanelState = null;
    return;
  }
  if (!bondPanel) {
    bondPanel = document.createElement('div');
    bondPanel.className = 'bond-panel';
    bondPanel.innerHTML = `
      <div class="bp-row bp-ref"><span>基準の結合</span><select id="bp-ref"></select></div>
      <div class="bp-row"><span>長さ</span><input id="bp-len" type="number" step="5" min="5"> %<button id="bp-len-std" title="標準の長さ（100%）に戻す">100%</button></div>
      <div class="bp-row"><span id="bp-ang-label">角度</span><input id="bp-ang" type="number" step="1"> °<select id="bp-ang-ref"></select></div>
      <div class="bp-hint">数値を入れて Enter で反映（長さは標準の何 % か）</div>`;
    svg.parentElement.appendChild(bondPanel);
    bondPanel.addEventListener('pointerdown', e => e.stopPropagation());
    bondPanel.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); applyBondPanel(); }
      if (e.key === 'Escape') { e.target.blur(); }
    });
    bondPanel.querySelector('#bp-len').addEventListener('change', applyBondPanel);
    bondPanel.querySelector('#bp-ang').addEventListener('change', applyBondPanel);
    bondPanel.querySelector('#bp-len-std').addEventListener('click', () => { bondPanel.querySelector('#bp-len').value = 100; applyBondPanel(); });
    bondPanel.querySelector('#bp-ref').addEventListener('change', () => { bondPanelState.ref = +bondPanel.querySelector('#bp-ref').value; bondPanelState.angRef = null; fillBondPanel(true); });
    bondPanel.querySelector('#bp-ang-ref').addEventListener('change', () => { bondPanelState.angRef = +bondPanel.querySelector('#bp-ang-ref').value; fillBondPanel(true); });
  }
  if (!bondPanelState || bondPanelState.atom !== atom.id) bondPanelState = { atom: atom.id, ref: nbs[0].id, angRef: null };
  if (!nbs.some(n => n.id === bondPanelState.ref)) bondPanelState.ref = nbs[0].id;
  bondPanel.hidden = false;
  fillBondPanel(false);
}
const atomName = a => (isLabeled(a) ? a.el : 'C');
function bondPanelGeom() {
  const st = bondPanelState;
  const a = atomById(st.atom), n = atomById(st.ref);
  const others = bondsOf(n.id).map(b => atomById(otherEnd(b, n.id))).filter(o => o && o.id !== a.id);
  if (st.angRef !== null && !others.some(o => o.id === st.angRef)) st.angRef = null;
  if (st.angRef === null && others.length) st.angRef = others[0].id;
  const m = st.angRef !== null ? atomById(st.angRef) : null;
  return { a, n, m, others };
}
function fillBondPanel(force) {
  const st = bondPanelState;
  const { a, n, m, others } = bondPanelGeom();
  const nbs = bondsOf(a.id).map(b => atomById(otherEnd(b, a.id))).filter(Boolean);
  const refSel = bondPanel.querySelector('#bp-ref');
  bondPanel.querySelector('.bp-ref').hidden = nbs.length < 2;
  refSel.innerHTML = nbs.map((x, i) => `<option value="${x.id}">${atomName(a)}–${atomName(x)}（${i + 1}）</option>`).join('');
  refSel.value = st.ref;
  const angSel = bondPanel.querySelector('#bp-ang-ref');
  angSel.hidden = others.length < 2;
  angSel.innerHTML = others.map((x, i) => `<option value="${x.id}">${atomName(x)}（${i + 1}）との角</option>`).join('');
  if (m) angSel.value = m.id;
  bondPanel.querySelector('#bp-ang-label').textContent = m ? '結合角' : '向き';
  bondPanel.querySelector('#bp-ang').title = m ? `${atomName(m)}–${atomName(n)}–${atomName(a)} の角度` : '右向きを 0°、反時計回りを＋とした向き';
  const lenIn = bondPanel.querySelector('#bp-len'), angIn = bondPanel.querySelector('#bp-ang');
  const len = dist(a, n) / style.bondLength * 100;
  const dirA = Math.atan2(-(a.y - n.y), a.x - n.x);
  let ang;
  if (m) {
    const dirM = Math.atan2(-(m.y - n.y), m.x - n.x);
    ang = Math.abs(((dirA - dirM) * 180 / Math.PI + 540) % 360 - 180);
  } else ang = ((dirA * 180 / Math.PI) + 360) % 360;
  if (force || document.activeElement !== lenIn) lenIn.value = Math.round(len * 10) / 10;
  if (force || document.activeElement !== angIn) angIn.value = Math.round(ang * 10) / 10;
  // 原子の右下に置く
  const k = scale(), r = svg.getBoundingClientRect(), mr = svg.parentElement.getBoundingClientRect();
  bondPanel.style.left = (r.left - mr.left + view.ox + a.x * k + 18) + 'px';
  bondPanel.style.top = (r.top - mr.top + view.oy + a.y * k + 14) + 'px';
}
function applyBondPanel() {
  if (!bondPanelState) return;
  const { a, n, m } = bondPanelGeom();
  const len = parseFloat(bondPanel.querySelector('#bp-len').value);
  const ang = parseFloat(bondPanel.querySelector('#bp-ang').value);
  if (!(len > 0) || Number.isNaN(ang)) return;
  const L = style.bondLength * len / 100;
  let dir;   // 数学の向き（y は上が＋）
  if (m) {
    const dirM = Math.atan2(-(m.y - n.y), m.x - n.x);
    const dirA = Math.atan2(-(a.y - n.y), a.x - n.x);
    // いまと同じ側（時計回り／反時計回り）に保つ
    const side = Math.sin(dirA - dirM) >= 0 ? 1 : -1;
    dir = dirM + side * ang * Math.PI / 180;
  } else dir = ang * Math.PI / 180;
  const nx = n.x + Math.cos(dir) * L, ny = n.y - Math.sin(dir) * L;
  if (Math.abs(nx - a.x) < 1e-6 && Math.abs(ny - a.y) < 1e-6) return;
  commit();
  a.x = nx; a.y = ny;
  changed();
  fillBondPanel(true);
}

// =========================================================
// 分子式・分子量（選択中の構造、なければ全体）
// =========================================================
function updateFormulaBox() {
  const box = document.getElementById('formula-box');
  if (!box || !window.Formula) return;
  const sel = [...selectedAtomIds()];
  const atoms = sel.length ? sel.map(atomById).filter(Boolean) : mol.atoms;
  if (!atoms.length) { box.hidden = true; return; }
  const r = Formula.compute(atoms, a => implicitH(a));
  const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  let f = r.parts.map(([e, n]) => esc(e) + (n > 1 ? `<sub>${n}</sub>` : '')).join('');
  if (r.charge) f += `<sup>${Math.abs(r.charge) > 1 ? Math.abs(r.charge) : ''}${r.charge > 0 ? '+' : '−'}</sup>`;
  box.innerHTML =
    `<div class="fb-title">${sel.length ? '選択中の構造' : '全体'}</div>` +
    `<div class="fb-row"><span>分子式</span><b>${f || '—'}</b></div>` +
    `<div class="fb-row"><span>分子量</span><b>${r.mw.toFixed(4)}</b></div>` +
    `<div class="fb-row"><span>精密質量</span><b>${r.exact == null ? '—' : r.exact.toFixed(4)}</b></div>` +
    (r.unknown.length ? `<div class="fb-warn">計算に入っていない略号: ${esc([...new Set(r.unknown)].join(', '))}</div>` : '') +
    `<div class="fb-smiles"><span>SMILES</span><code id="fb-smiles-text">…</code><button type="button" id="fb-smiles-copy" title="SMILES をコピー">コピー</button></div>`;
  box.hidden = false;
  showSmiles(atoms);
}

// ---- SMILES（OpenChemLib で作る。初めて使うときだけ読み込む） ----
let smilesOCL = null, smilesKey = '', smilesVal = '';
function loadSmilesOCL() {
  if (!smilesOCL) {
    smilesOCL = (async () => {
      const OCL = await import('./vendor/openchemlib.js');
      try { const res = await fetch('vendor/ocl-resources.json'); OCL.Resources.register(await res.text()); } catch (e) { /* SMILES だけなら無くても動く */ }
      return OCL;
    })();
    smilesOCL.catch(() => { smilesOCL = null; });
  }
  return smilesOCL;
}
// 略号（OH, NH2 のような「元素 + H」だけは元素として扱う。OMe, Ph などは SMILES にできない）
function smilesElement(at) {
  if (!at.label || at.label === at.el) return at.el;
  const m = /^(?:H\d*)?([A-Z][a-z]?)(?:H\d*)?$/.exec(at.label);
  return m && m[1] === at.el ? at.el : null;
}
function smilesMolfile(atoms) {
  const pos = new Map(atoms.map((at, k) => [at.id, k]));
  const bonds = mol.bonds.filter(b => pos.has(b.a) && pos.has(b.b));
  const pad = (v, w) => String(v).padStart(w);
  const f = v => v.toFixed(4).padStart(10);
  const s = 1 / (style.bondLength || 14.4);
  let out = '\n  BoronDraw\n\n' + pad(atoms.length, 3) + pad(bonds.length, 3) + '  0  0  0  0  0  0  0  0999 V2000\n';
  for (const at of atoms) out += f(at.x * s) + f(-at.y * s) + f(0) + ' ' + smilesElement(at).padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0\n';
  for (const b of bonds) {
    // くさび・破線も立体の情報として渡す（a→b の向きで a が根元）
    const st = b.stereo === 'wedge' ? 1 : b.stereo === 'hashwedge' ? 6 : 0;
    out += pad(pos.get(b.a) + 1, 3) + pad(pos.get(b.b) + 1, 3) + pad(Math.min(3, Math.max(1, b.order || 1)), 3) + pad(st, 3) + '\n';
  }
  const ch = atoms.filter(at => at.charge);
  for (let k = 0; k < ch.length; k += 8) {
    const part = ch.slice(k, k + 8);
    out += 'M  CHG' + pad(part.length, 3) + part.map(at => pad(pos.get(at.id) + 1, 4) + pad(at.charge, 4)).join('') + '\n';
  }
  return out + 'M  END\n';
}
async function showSmiles(atoms) {
  const put = t => { const el = document.getElementById('fb-smiles-text'); if (el) el.textContent = t; };
  const bad = atoms.filter(at => !smilesElement(at));
  if (bad.length) { smilesVal = ''; put(`略号（${[...new Set(bad.map(at => at.label))].join(', ')}）があるので作れません`); return; }
  const molf = smilesMolfile(atoms);
  if (molf === smilesKey) { put(smilesVal || '—'); return; }
  try {
    const OCL = await loadSmilesOCL();
    const m = OCL.Molecule.fromMolfile(molf);
    smilesVal = m.toIsomericSmiles();
  } catch (e) { smilesVal = ''; }
  smilesKey = molf;
  // 計算中に選択が変わっていたら、新しい方の表示に任せる
  if (smilesMolfile(atoms) === molf) put(smilesVal || '作れませんでした');
}
document.addEventListener('click', e => {
  if (!e.target.closest('#fb-smiles-copy') || !smilesVal) return;
  navigator.clipboard.writeText(smilesVal).then(() => showToast('SMILES をコピーしました: ' + smilesVal), () => showToast('コピーできませんでした'));
});

// =========================================================
// 書式（ACS 1996 / Wiley / RSC）の切り替え
// 描いてある図は、新しい結合の長さに合わせて拡大・縮小する（ChemDraw の「書式を適用」と同じ）
// =========================================================
function setStyleValues(name) {
  styleName = name;
  Object.assign(style, STYLE_PRESETS[name]);
  const sel = document.getElementById('style-select');
  if (sel) sel.value = name;
}
function applyStyle(name) {
  if (!STYLE_PRESETS[name] || name === styleName) return;
  commit();
  const k = STYLE_PRESETS[name].bondLength / style.bondLength;
  const fk = STYLE_PRESETS[name].fontSize / style.fontSize;
  const pts = [...mol.atoms, ...mol.texts, ...mol.arrows.flatMap(a => [a.p1, a.p2]), ...mol.brackets.flatMap(b => [b.p1, b.p2]), ...mol.shapes.map(sh => sh.c)];
  if (pts.length) {
    const cx = (Math.min(...pts.map(q => q.x)) + Math.max(...pts.map(q => q.x))) / 2;
    const cy = (Math.min(...pts.map(q => q.y)) + Math.max(...pts.map(q => q.y))) / 2;
    for (const q of pts) { q.x = cx + (q.x - cx) * k; q.y = cy + (q.y - cy) * k; }
    for (const sh of mol.shapes) sh.r *= k;
    for (const t of mol.texts) if (t.size) t.size = Math.round(t.size * fk * 10) / 10;
  }
  setStyleValues(name);
  fontSizeMain.value = fontSizeInput.value = style.fontSize;
  changed();
  showToast(`書式を「${STYLE_NAMES[name]}」にしました（元に戻すで戻せます）`);
}
document.getElementById('style-select').addEventListener('change', e => applyStyle(e.target.value));

// =========================================================
// 文字の大きさ（pt）
// =========================================================
const fontSizeInput = document.getElementById('font-size');
const fontSizeMain = document.getElementById('font-size-main');
function applyFontSize(v) {
  v = Math.round(Math.max(4, Math.min(72, +v || style.fontSize)) * 10) / 10;
  fontSizeInput.value = v;
  fontSizeMain.value = v;
  tool.fontSize = v;
  if (editing) {
    // 入力中のテキスト: 入力欄の大きさをすぐ変え、確定時に反映
    editing_pendingSize = v;
    editing_sizeChanged = true;
    const fsPx = v * scale();
    const oldTop = parseFloat(textEditor.style.top);
    const oldPx = parseFloat(textEditor.style.fontSize);
    textEditor.style.fontSize = fsPx + 'px';
    textEditor.style.top = (oldTop + oldPx * 1.02 - fsPx * 1.02) + 'px';
    positionTextBar();
    refocusEditor();
    return;
  }
  const texts = [...selection].filter(k => k[0] === 't').map(k => textById(+k.slice(1))).filter(Boolean);
  if (!texts.length) return;
  commit();
  for (const t of texts) { if (v === style.fontSize) delete t.size; else t.size = v; }
  changed();
}
for (const inp of [fontSizeInput, fontSizeMain]) {
  inp.addEventListener('change', () => applyFontSize(inp.value));
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyFontSize(inp.value); } e.stopPropagation(); });
}
for (const b of document.querySelectorAll('[data-fs-step]')) {
  b.addEventListener('mousedown', e => e.preventDefault());
  b.addEventListener('click', () => applyFontSize((+fontSizeInput.value || style.fontSize) + +b.dataset.fsStep));
}

// =========================================================
// ファイルを開く（ChemDraw の .cdx / .cdxml）
// =========================================================
function fitView() {
  const pts = [
    ...mol.atoms, ...mol.texts,
    ...mol.arrows.flatMap(a => [a.p1, a.p2]), ...mol.brackets.flatMap(b => [b.p1, b.p2]),
    ...mol.shapes.map(s => s.c),
  ];
  if (!pts.length) return;
  const r = svg.getBoundingClientRect();
  const x0 = Math.min(...pts.map(q => q.x)) - 20, x1 = Math.max(...pts.map(q => q.x)) + 20;
  const y0 = Math.min(...pts.map(q => q.y)) - 20, y1 = Math.max(...pts.map(q => q.y)) + 20;
  // 全体が入る倍率（最大 200%）
  const z = Math.min(2, (r.width / (x1 - x0)) / PX_PER_PT, (r.height / (y1 - y0)) / PX_PER_PT);
  view.zoom = Math.max(0.25, z);
  view.ox = r.width / 2 - ((x0 + x1) / 2) * scale();
  view.oy = r.height / 2 - ((y0 + y1) / 2) * scale();
  document.getElementById('zoom-label').textContent = `${Math.round(view.zoom * 100)}%`;
}

async function openFile(file) {
  if (!file) return;
  // 立体構造のファイル（CIF / PDB / XYZ / MOL）は立体モデルで開く
  if (StructIO.isStructFile(file.name)) {
    try {
      const data = StructIO.parse(await file.text(), file.name);
      lastFileName = file.name.replace(/\.[^.]+$/, '') || 'structure';
      Model3D.show(data, file.name);
    } catch (e) {
      showToast('読み込めませんでした: ' + e.message);
    }
    return;
  }
  try {
    const buf = await file.arrayBuffer();
    const { mol: loaded, nextId: n } = CDX.load(buf, file.name);
    lastFileName = file.name.replace(/\.[^.]+$/, '') || 'structure';
    const total = loaded.atoms.length + loaded.arrows.length + loaded.texts.length + loaded.shapes.length + (loaded.fills || []).length;
    if (!total) { showToast('このファイルには読み込める図がありませんでした'); return; }
    commit();
    mol = loaded;
    if (!mol.fills) mol.fills = [];
    nextId = n;
    selection.clear();
    hover = null;
    fitView();
    changed();
    showToast(`「${file.name}」を開きました（元に戻すで前の図に戻せます）`);
  } catch (e) {
    showToast('読み込めませんでした: ' + e.message);
  }
}

let toastTimer = null;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

const fileInput = document.getElementById('file-input');
document.getElementById('open-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { openFile(fileInput.files[0]); fileInput.value = ''; });
// 描画エリアにファイルをドラッグ＆ドロップしても開ける
svg.addEventListener('dragover', e => { e.preventDefault(); svg.classList.add('drop-target'); });
svg.addEventListener('dragleave', () => svg.classList.remove('drop-target'));
svg.addEventListener('drop', e => {
  e.preventDefault();
  svg.classList.remove('drop-target');
  openFile(e.dataTransfer.files[0]);
});

// =========================================================
// 表示の拡大縮小とスクロール
// =========================================================
function setZoom(z, cx, cy) {
  z = Math.min(8, Math.max(0.25, z));
  const r = svg.getBoundingClientRect();
  if (cx === undefined) { cx = r.width / 2; cy = r.height / 2; }
  // (cx, cy) の位置にあるものが動かないように拡大する
  const mx = (cx - view.ox) / scale(), my = (cy - view.oy) / scale();
  view.zoom = z;
  view.ox = cx - mx * scale();
  view.oy = cy - my * scale();
  document.getElementById('zoom-label').textContent = `${Math.round(z * 100)}%`;
  render();
}

// トラックパッドの2本指スクロールで移動、ピンチ（または ⌘/Ctrl+ホイール）で拡大縮小
svg.addEventListener('wheel', evt => {
  evt.preventDefault();
  const r = svg.getBoundingClientRect();
  if (evt.ctrlKey || evt.metaKey) {
    setZoom(view.zoom * Math.exp(-evt.deltaY * 0.01), evt.clientX - r.left, evt.clientY - r.top);
  } else {
    view.ox -= evt.deltaX;
    view.oy -= evt.deltaY;
    render();
  }
}, { passive: false });

document.getElementById('zoom-in').addEventListener('click', () => setZoom(view.zoom * 1.25));
document.getElementById('zoom-out').addEventListener('click', () => setZoom(view.zoom / 1.25));
document.getElementById('zoom-label').addEventListener('click', () => setZoom(1));

// =========================================================
// 起動
// =========================================================
try {
  const saved = localStorage.getItem('chem-editor-autosave');
  if (saved) restore(saved);
} catch (e) { /* 保存データが壊れていたら無視 */ }

setTool({ kind: 'bond', order: 1 });
render();
// iPhone: ページ全体が拡大されてツールバーが見えなくなるのを防ぐ（拡大は描画エリアの 2 本指操作で行う）
for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
// タッチ画面で開いたとき、最初に一度だけ指での操作方法を知らせる
if (window.matchMedia('(pointer: coarse)').matches) {
  try {
    if (!localStorage.getItem('chem-editor-touch-hint')) {
      showToast('2 本指で拡大・移動できます。選択ツールでダブルタップすると分子全体を選択。ツールバーは横にスクロールできます');
      localStorage.setItem('chem-editor-touch-hint', '1');
    }
  } catch (e) { /* localStorage が使えないときは何もしない */ }
}

// テスト用に外から触れるようにしておく
window.chemEditor = { get mol() { return mol; }, style, view, scale, undo, redo };

// 立体モデル（ボール＆スティック／スフィア）: 選んでいる分子、なければ全部
// 立体モデルを構造式に直して描画エリアに置く
Model3D.onToStructure = async ({ atoms, bonds, flat, orders }) => {
  const order = orders ? bonds.map(b => b[2] || 1) : StructIO.assignOrders(atoms, bonds);
  // C・N・O・S についた水素は省く（構造式では自動で表示される）
  const nb = atoms.map(() => []);
  bonds.forEach(([i, j]) => { nb[i].push(j); nb[j].push(i); });
  const keep = atoms.map((a, i) => a.el !== 'H' || !nb[i].length || !nb[i].every(j => ['C', 'N', 'O', 'S'].includes(atoms[j].el)));
  const idx = [], at = new Map();
  atoms.forEach((a, i) => { if (keep[i]) { at.set(i, idx.length); idx.push(i); } });
  if (!idx.length) return false;
  const bl = bonds.map((b, k) => ({ i: b[0], j: b[1], o: order[k] })).filter(b => keep[b.i] && keep[b.j]);
  // 2D の座標（Å）
  let P = idx.map(i => [atoms[i].x, -atoms[i].y, atoms[i].z]);
  let unit = 1.5;   // この長さ（Å）を構造式の 1 結合にする
  if (flat) {
    try {
      const OCL = await Model3D.loadOCL();
      const m = new OCL.Molecule(idx.length, bl.length);
      idx.forEach(i => {
        const n = m.addAtom(OCL.Molecule.getAtomicNoFromLabel(atoms[i].el));
        if (atoms[i].charge) m.setAtomCharge(n, atoms[i].charge);
      });
      for (const b of bl) m.setBondOrder(m.addBond(at.get(b.i), at.get(b.j)), b.o);
      m.inventCoordinates();
      P = idx.map((_, n) => [m.getAtomX(n), m.getAtomY(n), 0]);
      unit = bl.length ? bl.reduce((t, b) => t + Math.hypot(P[at.get(b.i)][0] - P[at.get(b.j)][0], P[at.get(b.i)][1] - P[at.get(b.j)][1]), 0) / bl.length : 1;
    } catch (e) {
      showToast('平面に並べ直せませんでした: ' + e.message);
      return false;
    }
  } else if (bl.length) {
    // 重い原子どうしの結合の長さの中央値を 1 結合に
    const ds = bl.filter(b => atoms[b.i].el !== 'H' && atoms[b.j].el !== 'H').map(b => Math.hypot(atoms[b.i].x - atoms[b.j].x, atoms[b.i].y - atoms[b.j].y, atoms[b.i].z - atoms[b.j].z)).sort((p, q) => p - q);
    if (ds.length) unit = ds[ds.length >> 1];
    // ホウ素クラスターなどのかご形は、ラベルが重ならないよう大きめに描く（正二十面体ボタンと同じ考え方）
    const cage = bl.filter(b => atoms[b.i].el === 'B' && atoms[b.j].el === 'B').length;
    if (cage >= bl.length / 3 && cage >= 6) unit /= 2.4;
  }
  const f = style.bondLength / unit;
  const r = svg.getBoundingClientRect();
  let cx = (r.width / 2 - view.ox) / scale(), cy = (r.height / 2 - view.oy) / scale();
  const mx = P.reduce((t, p) => t + p[0], 0) / P.length, my = P.reduce((t, p) => t + p[1], 0) / P.length, mz = P.reduce((t, p) => t + p[2], 0) / P.length;
  // すでに図があるときは、その右に並べて置く
  if (mol.atoms.length) {
    const minX = Math.min(...P.map(p => (p[0] - mx) * f));
    const right = Math.max(...mol.atoms.map(a => a.x));
    const top = Math.min(...mol.atoms.map(a => a.y)), bottom = Math.max(...mol.atoms.map(a => a.y));
    if (cx + minX < right + style.bondLength * 2) cx = right + style.bondLength * 2 - minX;
    cy = (top + bottom) / 2;
  }
  commit();
  selection.clear();
  const ids = idx.map((i, n) => {
    const a = addAtom(cx + (P[n][0] - mx) * f, cy + (P[n][1] - my) * f, atoms[i].el);
    if (!flat) a.z = (P[n][2] - mz) * f;
    if (atoms[i].charge) a.charge = atoms[i].charge;
    selection.add('a' + a.id);
    return a.id;
  });
  for (const b of bl) {
    const bond = addBond(ids[at.get(b.i)], ids[at.get(b.j)], Math.min(3, b.o));
    if (!bond) continue;
    selection.add('b' + bond.id);
    // 手前の結合が奥の結合の上に描かれるように
    if (!flat) { const z = (P[at.get(b.i)][2] + P[at.get(b.j)][2]) / 2 - mz; if (Math.abs(z) > 0.3) bond.depth = z > 0 ? 1 : -1; }
  }
  // 画面からはみ出すときは全体が見えるように
  const vr = svg.getBoundingClientRect(), sc = scale();
  if (ids.some(id => { const a = atomById(id); const X = a.x * sc + view.ox, Y = a.y * sc + view.oy; return X < 0 || Y < 0 || X > vr.width || Y > vr.height; })) fitView();
  changed();
  showToast(flat ? '平面の構造式にして置きました（元に戻すで取り消せます）' : '見ていた向きのまま構造式にして置きました（3D 回転で向きを変えられます）');
  return true;
};

document.getElementById('model3d-btn').addEventListener('click', () => {
  let ids = selectedAtomIds();
  if (!ids.size) ids = new Set(mol.atoms.map(a => a.id));
  const atoms = mol.atoms.filter(a => ids.has(a.id));
  const bonds = mol.bonds.filter(b => ids.has(b.a) && ids.has(b.b));
  Model3D.open(atoms, bonds, style.bondLength);
});

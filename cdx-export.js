// ChemDraw バイナリ形式（.cdx）への書き出し
// 仕様: CDX File Format（ChemDraw SDK / Revvity 公開ドキュメント）
// 使い方: CDX.write(doc) → ArrayBuffer
//   doc = { mol, style, labels: Map(atomId → 'NH2' など), textBoxes: Map(textId → {x,y,width,height}) }
(function () {
  const ELEMENTS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn ' +
    'Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd ' +
    'Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn').split(' ');
  const Z = sym => ELEMENTS.indexOf(sym) + 1; // 0 = 元素でない（略号など）

  // 書き込み用のバイト列
  class Writer {
    constructor() { this.buf = new Uint8Array(4096); this.n = 0; }
    ensure(k) {
      if (this.n + k <= this.buf.length) return;
      const nb = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
      nb.set(this.buf); this.buf = nb;
    }
    bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.n); this.n += arr.length; }
    u8(v) { this.ensure(1); this.buf[this.n++] = v & 0xff; }
    u16(v) { this.u8(v); this.u8(v >> 8); }
    i32(v) { v = v | 0; this.u8(v); this.u8(v >> 8); this.u8(v >> 16); this.u8(v >> 24); }
    out() { return this.buf.slice(0, this.n).buffer; }
  }
  // 1つのプロパティの中身を組み立てる
  const val = {
    i8: v => [v & 0xff],
    i16: v => [v & 0xff, (v >> 8) & 0xff],
    i32: v => { v = v | 0; return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]; },
  };
  const coord = v => val.i32(Math.round(v * 65536));                 // pt → CDX 座標
  const point2d = p => [...coord(p.y), ...coord(p.x)];                 // 縦, 横 の順
  const point3d = p => [...coord(p.x), ...coord(p.y), ...coord(0)];
  const rect = b => [...coord(b.y0), ...coord(b.x0), ...coord(b.y1), ...coord(b.x1)]; // 上 左 下 右

  // 文字列を Windows-1252 にする（表せない文字は ?）
  const CP1252_EXTRA = { 0x20ac: 0x80, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2013: 0x96, 0x2014: 0x97, 0x2122: 0x99, 0x2022: 0x95, 0x2026: 0x85 };
  function encode(str) {
    const out = [];
    for (const ch of str) {
      let c = ch.codePointAt(0);
      if (c === 0x2212) c = 0x2d; // 全角マイナス記号 → -
      if (c === 10) c = 13;       // 改行は CR
      if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) out.push(c);
      else if (CP1252_EXTRA[c]) out.push(CP1252_EXTRA[c]);
      else out.push(0x3f);
    }
    return out;
  }
  // CDXString: 書式の区切り（開始位置・フォント・字形・大きさ・色）＋本文
  function cdxString(runs) {
    const head = val.i16(runs.length), body = [];
    const styles = [];
    for (const r of runs) {
      styles.push(...val.i16(body.length), ...val.i16(r.font || 3), ...val.i16(r.face || 0), ...val.i16(Math.round((r.size || 10) * 20)), ...val.i16(r.color == null ? 3 : r.color));
      body.push(...encode(r.text));
    }
    return [...head, ...styles, ...body];
  }

  function write(doc) {
    const { mol, style } = doc;
    const labels = doc.labels || new Map();
    const textBoxes = doc.textBoxes || new Map();
    let id = 1;
    const nid = () => id++;

    // 色の表: 0=黒, 1=白 は固定。表の1番目(白)=2, 2番目(黒)=3, 以降が使った色
    const colors = ['#ffffff', '#000000'];
    const colorIndex = c => {
      if (!c || !/^#[0-9a-f]{6}$/i.test(c)) return 3;
      c = c.toLowerCase();
      let i = colors.indexOf(c);
      if (i < 0) { colors.push(c); i = colors.length - 1; }
      return i + 2;
    };

    // ---- 中身を先に組み立てる（色の表を確定させるため） ----
    const objects = []; // { tag, props: [[tag, bytes]], children }
    const P = (tag, bytes) => [tag, bytes];
    const allPts = [];
    let z = 1;

    // 環の塗りつぶし（背面）→ 閉じた曲線
    const fillObj = f => {
      const pts = f.atoms.map(aid => mol.atoms.find(a => a.id === aid)).filter(Boolean);
      const cp = [];
      for (const p of pts) cp.push(p, p, p);
      const props = [
        P(0x000A, val.i16(z++)),
        P(0x0301, val.i16(colorIndex(f.color))),
        P(0x0A23, [...val.i16(cp.length), ...cp.flatMap(point2d)]),
        P(0x0A39, []),   // Closed（中身なし = はい）
        P(0x0A37, val.i16(2)),
      ];
      return { tag: 0x8008, props };
    };
    // 丸 → 楕円のグラフィック
    const shapeObj = sh => {
      let ovalType = sh.filled === false ? 1 : 1 | 4;
      if ((sh.effect || '').split('+').includes('shadow')) ovalType |= 0x20;
      const c = sh.c;
      allPts.push({ x: c.x - sh.r, y: c.y - sh.r }, { x: c.x + sh.r, y: c.y + sh.r });
      return { tag: 0x8007, props: [
        P(0x000A, val.i16(z++)),
        P(0x0204, rect({ x0: c.x - sh.r, y0: c.y - sh.r, x1: c.x + sh.r, y1: c.y + sh.r })),
        P(0x0301, val.i16(colorIndex(sh.color))),
        P(0x0A00, val.i16(4)),
        P(0x0A04, val.i16(ovalType)),
        P(0x020D, point3d(c)),
        P(0x020E, point3d({ x: c.x + sh.r, y: c.y })),
        P(0x020F, point3d({ x: c.x, y: c.y - sh.r })),
      ] };
    };
    for (const f of mol.fills || []) if (f.layer !== 'front') objects.push(fillObj(f));
    for (const sh of mol.shapes || []) if (sh.layer !== 'front') objects.push(shapeObj(sh));

    // 構造式（分子ごとにフラグメント）
    const atomIdMap = new Map();
    const comps = [];
    const seen = new Set();
    for (const a of mol.atoms) {
      if (seen.has(a.id)) continue;
      const comp = [], stack = [a.id];
      seen.add(a.id);
      while (stack.length) {
        const v = stack.pop();
        comp.push(v);
        for (const b of mol.bonds) {
          const w = b.a === v ? b.b : b.b === v ? b.a : null;
          if (w != null && !seen.has(w)) { seen.add(w); stack.push(w); }
        }
      }
      comps.push(new Set(comp));
    }
    const fs = style.fontSize;
    for (const comp of comps) {
      const frag = { tag: 0x8003, props: [P(0x000A, val.i16(z++))], children: [] };
      const fragAtoms = mol.atoms.filter(a => comp.has(a.id));
      for (const a of fragAtoms) atomIdMap.set(a.id, nid());
      for (const a of fragAtoms) {
        allPts.push(a);
        const props = [P(0x0200, point2d(a))];
        const zz = Z(a.el);
        if (!zz) props.push(P(0x0400, val.i16(7)));          // 略号（Ph, OMe など）
        else if (zz !== 6) props.push(P(0x0402, val.i16(zz)));
        if (a.charge) props.push(P(0x0421, val.i8(a.charge)));
        if (a.color) props.push(P(0x0301, val.i16(colorIndex(a.color))));
        const node = { tag: 0x8004, id: atomIdMap.get(a.id), props, children: [] };
        const label = labels.get(a.id);
        if (label) {
          if (zz && label.length > a.el.length) props.push(P(0x042B, val.i16(+(label.match(/H(\d*)/) || [0, 1])[1] || 1)));
          const tx = a.x - fs * 0.33, ty = a.y + fs * 0.35;
          node.children.push({ tag: 0x8006, props: [
            P(0x0200, point2d({ x: tx, y: ty })),
            P(0x0700, cdxString([{ text: label, face: 0x60 | (a.bold ? 1 : 0) | (a.italic ? 2 : 0), size: fs, color: a.color ? colorIndex(a.color) : 3 }])),
          ] });
        }
        frag.children.push(node);
      }
      for (const b of mol.bonds) {
        if (!comp.has(b.a)) continue;
        const props = [P(0x0604, val.i32(atomIdMap.get(b.a))), P(0x0605, val.i32(atomIdMap.get(b.b)))];
        if (b.order === 2) props.push(P(0x0600, val.i16(2)));
        if (b.order === 3) props.push(P(0x0600, val.i16(4)));
        const disp = { hash: 2, hashwedge: 3, bold: 5, wedge: 6, hollow: 9 }[b.stereo];
        if (disp) props.push(P(0x0601, val.i16(disp)));
        if (b.order === 2 && b.pos !== undefined && b.pos !== null) {
          props.push(P(0x0603, val.i16(b.pos === 1 ? 0x0101 : b.pos === -1 ? 0x0102 : 0x0100)));
        }
        if (b.color) props.push(P(0x0301, val.i16(colorIndex(b.color))));
        frag.children.push({ tag: 0x8005, props });
      }
      objects.push(frag);
    }

    // テキスト
    for (const t of mol.texts || []) {
      const size = t.size || fs;
      const runs = (t.runs || []).filter(r => r.t).map(r => ({
        text: r.t, size, face: (r.v === 'sup' ? 0x40 : r.v === 'sub' ? 0x20 : 0) | (r.b ? 1 : 0) | (r.i ? 2 : 0),
        color: r.c ? colorIndex(r.c) : t.color ? colorIndex(t.color) : 3,
      }));
      if (!runs.length) continue;
      const props = [P(0x000A, val.i16(z++)), P(0x0200, point2d(t))];
      const bb = textBoxes.get(t.id);
      if (bb) {
        props.push(P(0x0204, rect({ x0: bb.x, y0: bb.y, x1: bb.x + bb.width, y1: bb.y + bb.height })));
        allPts.push({ x: bb.x, y: bb.y }, { x: bb.x + bb.width, y: bb.y + bb.height });
      } else allPts.push(t);
      props.push(P(0x0700, cdxString(runs)));
      objects.push({ tag: 0x8006, props });
    }

    // 括弧
    for (const br of mol.brackets || []) {
      const b = { x0: Math.min(br.p1.x, br.p2.x), y0: Math.min(br.p1.y, br.p2.y), x1: Math.max(br.p1.x, br.p2.x), y1: Math.max(br.p1.y, br.p2.y) };
      allPts.push({ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y1 });
      const props = [P(0x000A, val.i16(z++)), P(0x0204, rect(b)), P(0x0A00, val.i16(6)), P(0x0A06, val.i16(1))];
      if (br.color) props.push(P(0x0301, val.i16(colorIndex(br.color))));
      objects.push({ tag: 0x8007, props });
    }

    // 矢印
    // 2 本の完全な矢印の平衡は、ChemDraw では 2 本の矢印として書く
    const arrowList = [];
    for (const ar of mol.arrows || []) {
      if (ar.kind !== 'equil-full') { arrowList.push(ar); continue; }
      const d = Math.hypot(ar.p2.x - ar.p1.x, ar.p2.y - ar.p1.y) || 1;
      const nx = -(ar.p2.y - ar.p1.y) / d, ny = (ar.p2.x - ar.p1.x) / d, g = style.arrowGap * 2.4;
      const o = (p, s) => ({ x: p.x + nx * s, y: p.y + ny * s });
      arrowList.push({ ...ar, kind: 'reaction', p1: o(ar.p1, -g), p2: o(ar.p2, -g) }, { ...ar, kind: 'reaction', p1: o(ar.p2, g), p2: o(ar.p1, g) });
    }
    for (const ar of arrowList) {
      allPts.push(ar.p1, ar.p2);
      const props = [
        P(0x000A, val.i16(z++)),
        P(0x0204, rect({ x0: Math.min(ar.p1.x, ar.p2.x), y0: Math.min(ar.p1.y, ar.p2.y) - 2, x1: Math.max(ar.p1.x, ar.p2.x), y1: Math.max(ar.p1.y, ar.p2.y) + 2 })),
        P(0x0207, point3d(ar.p2)),
        P(0x0208, point3d(ar.p1)),
        P(0x0A20, val.i16(1000)), P(0x0A30, val.i16(875)), P(0x0A31, val.i16(250)),
      ];
      const shaft = Math.round(style.arrowGap / style.lineWidth * 100);
      if (ar.kind === 'equilibrium') {
        props.push(P(0x0A2F, val.i16(1)), P(0x0A35, val.i16(3)), P(0x0A36, val.i16(3)), P(0x0A33, val.i16(shaft)));
      } else if (ar.kind === 'retro') {
        props.push(P(0x0A2F, val.i16(3)), P(0x0A35, val.i16(2)), P(0x0A33, val.i16(shaft * 2)));
      } else {
        props.push(P(0x0A2F, val.i16(1)), P(0x0A35, val.i16(2)));
      }
      if (ar.color) props.push(P(0x0301, val.i16(colorIndex(ar.color))));
      if (ar.w && ar.w !== 1) props.push(P(0x0807, coord(style.lineWidth * ar.w)));
      objects.push({ tag: 0x8021, props });
    }

    for (const f of mol.fills || []) if (f.layer === 'front') objects.push(fillObj(f));
    for (const sh of mol.shapes || []) if (sh.layer === 'front') objects.push(shapeObj(sh));

    // ---- ファイルに書く ----
    const w = new Writer();
    w.bytes([0x56, 0x6a, 0x43, 0x44, 0x30, 0x31, 0x30, 0x30, 0x04, 0x03, 0x02, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const writeProp = (tag, bytes) => {
      w.u16(tag);
      if (bytes.length >= 0xffff) { w.u16(0xffff); w.i32(bytes.length); } else w.u16(bytes.length);
      w.bytes(bytes);
    };
    const writeObj = o => {
      w.u16(o.tag);
      w.i32(o.id || nid());
      for (const [t, b] of o.props) writeProp(t, b);
      for (const c of o.children || []) writeObj(c);
      w.u16(0);
    };

    const bbox = allPts.length
      ? { x0: Math.min(...allPts.map(p => p.x)), y0: Math.min(...allPts.map(p => p.y)), x1: Math.max(...allPts.map(p => p.x)), y1: Math.max(...allPts.map(p => p.y)) }
      : { x0: 0, y0: 0, x1: 100, y1: 100 };

    // 文書
    w.u16(0x8000); w.i32(nid());
    writeProp(0x0003, [...val.i16(0), ...encode('Chem Structure Editor (web)')]);
    writeProp(0x0204, rect(bbox));
    writeProp(0x0805, coord(style.bondLength));
    writeProp(0x0807, coord(style.lineWidth));
    writeProp(0x0806, coord(style.boldWidth));
    writeProp(0x0808, coord(style.marginWidth));
    writeProp(0x0809, coord(style.hashSpacing));
    writeProp(0x0804, val.i16(Math.round(style.bondSpacing * 1000)));
    writeProp(0x0803, val.i32(120 * 65536));
    // 原子記号と文字の既定（Arial 10pt）
    writeProp(0x081A, val.i16(3)); writeProp(0x081C, val.i16(Math.round(fs * 20))); writeProp(0x081E, val.i16(0x60));
    writeProp(0x081B, val.i16(3)); writeProp(0x081D, val.i16(Math.round(fs * 20)));
    // フォント表: Windows, Arial (id 3, Latin-1)
    const name = encode(style.fontFamily && !/[^\x20-\x7e]/.test(style.fontFamily) ? style.fontFamily.split(',')[0].replace(/['"]/g, '').trim() : 'Arial');
    writeProp(0x0100, [...val.i16(1), ...val.i16(1), ...val.i16(3), ...val.i16(1252), ...val.i16(name.length), ...name]);
    // 色の表
    const ct = [...val.i16(colors.length)];
    for (const c of colors) for (const k of [1, 3, 5]) { const v = parseInt(c.slice(k, k + 2), 16); ct.push(...val.i16(v * 257)); }
    writeProp(0x0300, ct);

    // ページ
    w.u16(0x8001); w.i32(nid());
    writeProp(0x0204, rect({ x0: 0, y0: 0, x1: Math.max(540, bbox.x1 + 36), y1: Math.max(720, bbox.y1 + 36) }));
    for (const o of objects) writeObj(o);
    w.u16(0); // ページ終わり
    w.u16(0); // 文書終わり
    return w.out();
  }

  const api = (typeof CDX !== 'undefined') ? CDX : {};
  api.write = write;
  if (typeof window !== 'undefined') window.CDX = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

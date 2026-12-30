'use strict';

/* =========================================================
 * ChemDraw ファイル（.cdx バイナリ / .cdxml XML）の読み込み
 *
 * どちらの形式も同じ「木構造」（オブジェクトとプロパティ）なので、
 * まず共通の形 { tag, id, props, children } に読み取り、
 * そのあとエディタのデータ（原子・結合・矢印・テキスト・括弧・丸）に変換する。
 * 座標の単位はどちらも pt（ChemDraw の座標は y が下向きで、エディタと同じ）。
 * ========================================================= */

const CDX = (() => {
  // ---------- 元素記号（原子番号順） ----------
  const ELEMENTS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn ' +
    'Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm ' +
    'Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu ' +
    'Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');

  // ---------- バイナリのタグ → CDXML の名前 ----------
  const OBJ_TAGS = {
    0x8000: 'CDXML', 0x8001: 'page', 0x8002: 'group', 0x8003: 'fragment', 0x8004: 'n',
    0x8005: 'b', 0x8006: 't', 0x8007: 'graphic', 0x8008: 'curve', 0x8017: 'bracketedgroup',
    0x8018: 'bracketattachment', 0x8019: 'crossingbond', 0x8021: 'arrow',
  };
  // プロパティ: [名前, 型]
  const PROP_TAGS = {
    0x0013: ['SupersededBy', 'u32'],
    0x0200: ['p', 'point2d'],
    0x0204: ['BoundingBox', 'rect'],
    0x0207: ['Head3D', 'point3d'],
    0x0208: ['Tail3D', 'point3d'],
    0x020D: ['Center3D', 'point3d'],
    0x020E: ['MajorAxisEnd3D', 'point3d'],
    0x020F: ['MinorAxisEnd3D', 'point3d'],
    0x0300: ['ColorTable', 'colortable'],
    0x0301: ['color', 'u16'],
    0x0400: ['NodeType', 'int'],
    0x0402: ['Element', 'int'],
    0x0421: ['Charge', 'int'],
    0x042B: ['NumHydrogens', 'int'],
    0x0600: ['Order', 'int'],
    0x0601: ['Display', 'int'],
    0x0603: ['DoublePosition', 'int'],
    0x0604: ['B', 'u32'],
    0x0605: ['E', 'u32'],
    0x0700: ['Text', 'string'],
    0x0701: ['Justification', 'int'],
    0x0A00: ['GraphicType', 'int'],
    0x0A02: ['ArrowType', 'int'],
    0x0A04: ['OvalType', 'int'],
    0x0A06: ['BracketType', 'int'],
    0x0A2F: ['ArrowheadType', 'int'],
    0x0A33: ['ArrowShaftSpacing', 'int'],
    0x0A35: ['ArrowheadHead', 'int'],
    0x0A36: ['ArrowheadTail', 'int'],
    0x0A37: ['FillType', 'int'],
    0x0A23: ['CurvePoints', 'curvepoints'],
  };

  // バイナリの数値 → CDXML の名前（変換処理を1つにまとめるため）
  const ENUMS = {
    NodeType: ['Unspecified', 'Element', 'ElementList', 'ElementListNickname', 'Nickname', 'Fragment',
      'Formula', 'GenericNickname', 'AnonymousAlternativeGroup', 'NamedAlternativeGroup',
      'MultiAttachment', 'VariableAttachment', 'ExternalConnectionPoint', 'LinkNode'],
    Display: ['Solid', 'Dash', 'Hash', 'WedgedHashBegin', 'WedgedHashEnd', 'Bold', 'WedgeBegin',
      'WedgeEnd', 'Wavy', 'HollowWedgeBegin', 'HollowWedgeEnd', 'WavyWedgeBegin', 'WavyWedgeEnd', 'Dot', 'DashDot'],
    GraphicType: ['Undefined', 'Line', 'Arc', 'Rectangle', 'Oval', 'Orbital', 'Bracket', 'Symbol'],
    BracketType: ['RoundPair', 'SquarePair', 'CurlyPair', 'Square', 'Curly', 'Round'],
    ArrowheadType: ['Unspecified', 'Solid', 'Hollow', 'Angle'],
    ArrowheadHead: ['Unspecified', 'None', 'Full', 'HalfLeft', 'HalfRight'],
    ArrowheadTail: ['Unspecified', 'None', 'Full', 'HalfLeft', 'HalfRight'],
    FillType: { 0: 'Unspecified', 1: 'None', 2: 'Solid', 4: 'Shaded' },
    DoublePosition: { 0: 'Center', 1: 'Right', 2: 'Left', 256: 'UserCenter', 257: 'UserRight', 258: 'UserLeft' },
    ArrowType: { 0: 'NoHead', 1: 'HalfHead', 2: 'FullHead', 4: 'Resonance', 8: 'Equilibrium', 16: 'Hollow', 32: 'RetroSynthetic' },
  };

  // =========================================================
  // .cdx（バイナリ）の読み取り
  // =========================================================
  function parseBinary(buffer) {
    const dv = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const head = String.fromCharCode(...bytes.slice(0, 8));
    if (head !== 'VjCD0100') throw new Error('ChemDraw の .cdx ファイルではないようです');

    let pos;
    const root = { tag: 'CDXML', id: 0, props: {}, children: [] };
    const stack = [];
    if (dv.getUint16(26, true) === 0x8000) {
      pos = 26;
    } else {
      // 文書オブジェクトの開始がヘッダーに含まれている形
      pos = 28;
      stack.push(root);
    }

    const COORD = 65536;   // 座標の単位は 1/65536 pt
    const readValue = (type, off, len) => {
      switch (type) {
        case 'u16': return dv.getUint16(off, true);
        case 'u32': return dv.getUint32(off, true);
        case 'int':
          if (len === 1) return dv.getInt8(off);
          if (len === 2) return dv.getInt16(off, true);
          if (len >= 4) return dv.getInt32(off, true);
          return 0;
        case 'point2d': return { y: dv.getInt32(off, true) / COORD, x: dv.getInt32(off + 4, true) / COORD };
        case 'curvepoints': {
          const n = dv.getUint16(off, true), list = [];
          for (let i = 0; i < n; i++) list.push({ y: dv.getInt32(off + 2 + i * 8, true) / COORD, x: dv.getInt32(off + 6 + i * 8, true) / COORD });
          return list;
        }
        case 'point3d': return { x: dv.getInt32(off, true) / COORD, y: dv.getInt32(off + 4, true) / COORD };
        case 'rect': return {
          top: dv.getInt32(off, true) / COORD, left: dv.getInt32(off + 4, true) / COORD,
          bottom: dv.getInt32(off + 8, true) / COORD, right: dv.getInt32(off + 12, true) / COORD,
        };
        case 'colortable': {
          const n = dv.getUint16(off, true);
          const list = [];
          for (let i = 0; i < n; i++) {
            const o = off + 2 + i * 6;
            list.push([dv.getUint16(o, true), dv.getUint16(o + 2, true), dv.getUint16(o + 4, true)].map(v => v / 65535));
          }
          return list;
        }
        case 'string': {
          const nStyles = dv.getUint16(off, true);
          const styles = [];
          for (let i = 0; i < nStyles; i++) {
            const o = off + 2 + i * 10;
            styles.push({ start: dv.getUint16(o, true), face: dv.getUint16(o + 4, true), size: dv.getUint16(o + 6, true) / 20, color: dv.getUint16(o + 8, true) });
          }
          const tb = bytes.slice(off + 2 + nStyles * 10, off + len);
          let text;
          try { text = new TextDecoder('utf-8', { fatal: true }).decode(tb); }
          catch (e) { text = new TextDecoder('windows-1252').decode(tb); }
          // 文字位置は1バイト単位なので、UTF-8 でなければそのまま使える
          const runs = styles.map((s, i) => ({
            text: text.slice(s.start, i + 1 < styles.length ? styles[i + 1].start : undefined),
            face: s.face, color: s.color, size: s.size,
          }));
          if (!runs.length) runs.push({ text, face: 0, color: 0 });
          return runs;
        }
        default: return null;
      }
    };

    while (pos + 2 <= bytes.length) {
      const tag = dv.getUint16(pos, true); pos += 2;
      if (tag === 0) {
        const done = stack.pop();
        if (!stack.length) { if (done !== root) root.children.push(done); break; }
        continue;
      }
      if (tag & 0x8000) {
        const id = dv.getUint32(pos, true); pos += 4;
        const obj = { tag: OBJ_TAGS[tag] || 'unknown', id, props: {}, children: [] };
        if (stack.length) stack[stack.length - 1].children.push(obj);
        else if (tag === 0x8000) { root.id = id; stack.push(root); continue; }
        stack.push(obj);
        continue;
      }
      let len = dv.getUint16(pos, true); pos += 2;
      if (len === 0xFFFF) { len = dv.getUint32(pos, true); pos += 4; }
      const def = PROP_TAGS[tag];
      if (def && stack.length && pos + len <= bytes.length) {
        let v = readValue(def[1], pos, len);
        const en = ENUMS[def[0]];
        if (en && typeof v === 'number') v = en[v] !== undefined ? en[v] : v;
        stack[stack.length - 1].props[def[0]] = v;
      }
      pos += len;
    }
    return root;
  }

  // =========================================================
  // .cdxml（XML）の読み取り
  // =========================================================
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('CDXML ファイルを読み取れませんでした');
    const nums = s => String(s).trim().split(/[\s,]+/).map(Number);
    const ints = new Set(['NodeType', 'Element', 'Charge', 'NumHydrogens', 'Order', 'color', 'B', 'E', 'SupersededBy', 'ArrowShaftSpacing']);
    const convert = el => {
      const obj = { tag: el.tagName, id: el.getAttribute('id'), props: {}, children: [] };
      for (const a of el.attributes) {
        const n = a.name, v = a.value;
        if (n === 'p') { const [x, y] = nums(v); obj.props.p = { x, y }; }
        else if (n === 'BoundingBox') { const [l, t, r, b] = nums(v); obj.props.BoundingBox = { left: l, top: t, right: r, bottom: b }; }
        else if (/3D$/.test(n)) { const [x, y] = nums(v); obj.props[n] = { x, y }; }
        else if (n === 'Order') obj.props.Order = parseFloat(v);
        else if (ints.has(n)) obj.props[n] = isNaN(+v) ? v : +v;
        else obj.props[n] = v;
      }
      if (el.tagName === 't') {
        // <t><s face="96" color="3">CH3</s></t>
        const runs = [];
        for (const s of el.getElementsByTagName('s')) {
          runs.push({ text: s.textContent, face: +(s.getAttribute('face') || 0), color: +(s.getAttribute('color') || 0), size: +(s.getAttribute('size') || 10) });
        }
        obj.props.Text = runs;
      }
      if (el.tagName === 'colortable') {
        obj.props.ColorTable = [...el.getElementsByTagName('color')].map(c => ['r', 'g', 'b'].map(k => +c.getAttribute(k)));
      }
      for (const c of el.children) if (c.tagName !== 's') obj.children.push(convert(c));
      return obj;
    };
    const root = convert(doc.documentElement);
    // CDXML の Order は 1 / 2 / 3 / 1.5 → バイナリの値に合わせる
    const fixOrder = o => {
      if (o.tag === 'b' && o.props.Order !== undefined) {
        const v = o.props.Order;
        o.props.Order = v === 2 ? 2 : v === 3 ? 4 : v === 1.5 ? 0x80 : 1;
      }
      o.children.forEach(fixOrder);
    };
    fixOrder(root);
    return root;
  }

  // =========================================================
  // 共通の木構造 → エディタのデータ
  // =========================================================
  function toEditor(root) {
    const out = { atoms: [], bonds: [], arrows: [], texts: [], brackets: [], shapes: [], fills: [] };
    const pendingCurves = [];
    let colors = null;   // 色テーブル
    const nodeMap = new Map();   // ChemDraw の id → エディタの原子
    let nextId = 1;
    const squareBrackets = [];

    const hex = v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
    // 色番号: 0 = 黒、1 = 白、2 以降は色テーブルの順番
    const colorOf = idx => {
      if (idx === undefined || idx === null || idx === 0) return undefined;
      if (idx === 1) return '#ffffff';
      const c = colors && colors[idx - 2];
      if (!c) return undefined;
      const h = '#' + c.map(hex).join('');
      return h === '#000000' ? undefined : h;
    };

    // テキストの書式 → エディタの runs（上付き・下付き）
    const toRuns = (runs) => {
      const res = [];
      let fb = false, fi = false, fc;   // 太字・斜体（face の 1 と 2）・文字ごとの色
      const base = colorOf(runs && runs[0] && runs[0].color);
      const push = (t, v) => {
        if (!t) return;
        const last = res[res.length - 1];
        if (last && last.v === v && !!last.b === fb && !!last.i === fi && (last.c || '') === (fc || '')) { last.t += t; return; }
        const r = { t, v };
        if (fb) r.b = true;
        if (fi) r.i = true;
        if (fc) r.c = fc;
        res.push(r);
      };
      for (const r of runs || []) {
        const t = (r.text || '').replace(/\r\n?/g, '\n');
        const f = r.face || 0;
        fb = !!(f & 1); fi = !!(f & 2);
        const rc = colorOf(r.color);
        fc = rc === base ? undefined : (rc || '#000000');
        if ((f & 0x60) === 0x60) {
          // 「化学式」書式: 元素記号や ) の直後の数字だけ下付き（例: CH3、(PPh3)4）
          const parts = t.split(/(\d+)/);
          parts.forEach((part, i) => {
            const prev = i > 0 ? parts[i - 1] : (res.length ? res[res.length - 1].t : '');
            const sub = /^\d+$/.test(part) && /[A-Za-z)\]]$/.test(prev);
            push(part, sub ? 'sub' : 'n');
          });
        } else if (f & 0x40) push(t, 'sup');
        else if (f & 0x20) push(t, 'sub');
        else push(t, 'n');
      }
      return res;
    };
    const plainText = runs => (runs || []).map(r => r.text || '').join('');

    const walk = (obj, parent) => {
      if (obj.props.ColorTable) colors = obj.props.ColorTable;
      if (obj.tag === 'colortable') { colors = obj.props.ColorTable; return; }

      switch (obj.tag) {
        case 'n': {
          const p = obj.props;
          if (!p.p) break;
          const type = p.NodeType || 'Unspecified';
          if (type === 'ExternalConnectionPoint') break;
          const labelObj = obj.children.find(c => c.tag === 't');
          const label = labelObj ? plainText(labelObj.props.Text).trim() : '';
          let el;
          if (type === 'Nickname' || type === 'Fragment' || type === 'Formula' || type === 'GenericNickname' ||
            type === 'ElementList' || type === 'ElementListNickname') {
            el = label || '?';   // 略号（OMe、Boc など）はそのまま表示
          } else {
            el = ELEMENTS[(p.Element || 6) - 1] || 'C';
          }
          const atom = { id: nextId++, x: p.p.x, y: p.p.y, el };
          if (p.Charge) atom.charge = p.Charge;
          const col = colorOf(labelObj && labelObj.props.Text && labelObj.props.Text[0] ? labelObj.props.Text[0].color : p.color);
          if (col) atom.color = col;
          out.atoms.push(atom);
          nodeMap.set(String(obj.id), atom);
          return;   // 略号の中身（展開された部分構造）は読まない
        }
        case 'b': {
          // 原子をすべて読んでから結合を作るため、後で処理する
          pendingBonds.push(obj);
          return;
        }
        case 't': {
          if (parent && parent.tag === 'n') return;
          const p = obj.props;
          if (!p.p || !p.Text) break;
          const runs = toRuns(p.Text);
          if (!runs.length) break;
          const t = { id: nextId++, x: p.p.x, y: p.p.y, runs };
          const sz = p.Text[0] && p.Text[0].size;
          if (sz && Math.abs(sz - 10) > 0.01) t.size = sz;
          const col = colorOf(p.Text[0] && p.Text[0].color);
          if (col) t.color = col;
          out.texts.push(t);
          return;
        }
        case 'arrow': {
          const p = obj.props;
          if (!p.Head3D || !p.Tail3D) break;
          addArrow(p.Tail3D, p.Head3D, p, obj);
          return;
        }
        case 'graphic': {
          const p = obj.props;
          if (p.SupersededBy) return;   // 新しい形式の矢印などに置き換え済み
          const bb = p.BoundingBox;
          if (!bb) break;
          if (p.GraphicType === 'Line') {
            const at = p.ArrowType;
            if (at === undefined || at === 'NoHead' || at === 0) break;
            // 線: BoundingBox の (left, top) が矢じり側、(right, bottom) が根元
            addArrow({ x: bb.right, y: bb.bottom }, { x: bb.left, y: bb.top }, p, obj);
          } else if (p.GraphicType === 'Oval') {
            let c, r;
            if (p.Center3D && p.MajorAxisEnd3D) {
              c = p.Center3D;
              r = Math.hypot(p.MajorAxisEnd3D.x - c.x, p.MajorAxisEnd3D.y - c.y);
            } else {
              c = { x: (bb.left + bb.right) / 2, y: (bb.top + bb.bottom) / 2 };
              r = Math.abs(bb.right - bb.left) / 2;
            }
            const ot = p.OvalType;
            const filled = (typeof ot === 'number' && (ot & 4) !== 0) || (typeof ot === 'string' && /Filled/.test(ot)) || p.FillType === 'Solid';
            out.shapes.push({ id: nextId++, c: { x: c.x, y: c.y }, r, color: colorOf(p.color) || '#000000', layer: 'back', filled });
          } else if (p.GraphicType === 'Bracket') {
            const box = { x0: Math.min(bb.left, bb.right), x1: Math.max(bb.left, bb.right), y0: Math.min(bb.top, bb.bottom), y1: Math.max(bb.top, bb.bottom) };
            if (p.BracketType === 'SquarePair') {
              out.brackets.push({ id: nextId++, p1: { x: box.x0, y: box.y0 }, p2: { x: box.x1, y: box.y1 } });
            } else if (p.BracketType === 'Square' || p.BracketType === undefined) {
              squareBrackets.push(box);
            }
          }
          return;
        }
        case 'curve': {
          // 塗りつぶした閉じた曲線 → 環の塗りつぶし（頂点が原子と重なるときだけ）
          const p = obj.props;
          let pts = p.CurvePoints;
          if (typeof pts === 'string') {
            const nums = pts.trim().split(/[\s,]+/).map(Number);
            pts = [];
            for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
          }
          if (Array.isArray(pts) && (p.FillType === 'Solid' || p.FillType === 2)) pendingCurves.push({ pts, color: colorOf(p.color) });
          return;
        }
        default: break;
      }
      for (const c of obj.children) walk(c, obj);
    };

    const arrowKind = (p) => {
      const at = p.ArrowType;
      if (at === 'Equilibrium' || at === 8) return 'equilibrium';
      if (at === 'RetroSynthetic' || at === 32) return 'retro';
      const h = p.ArrowheadHead, t = p.ArrowheadTail;
      if ((h === 'HalfLeft' || h === 'HalfRight') && (t === 'HalfLeft' || t === 'HalfRight') && p.ArrowShaftSpacing) return 'equilibrium';
      if (p.ArrowheadType === 'Angle' && p.ArrowShaftSpacing) return 'retro';
      return 'reaction';
    };
    const addArrow = (tail, head, p) => {
      const ar = { id: nextId++, kind: arrowKind(p), p1: { x: tail.x, y: tail.y }, p2: { x: head.x, y: head.y } };
      const col = colorOf(p.color);
      if (col) ar.color = col;
      out.arrows.push(ar);
    };

    const pendingBonds = [];
    walk(root, null);

    for (const obj of pendingBonds) {
      const p = obj.props;
      const A = nodeMap.get(String(p.B)), B = nodeMap.get(String(p.E));
      if (!A || !B || A === B) continue;
      const order = p.Order === 2 ? 2 : p.Order === 4 ? 3 : 1;
      const bond = { id: nextId++, a: A.id, b: B.id, order };
      const d = p.Display;
      const stereo = {
        WedgeBegin: ['wedge', false], WedgeEnd: ['wedge', true],
        WedgedHashBegin: ['hashwedge', false], WedgedHashEnd: ['hashwedge', true],
        HollowWedgeBegin: ['hollow', false], HollowWedgeEnd: ['hollow', true],
        Bold: ['bold', false], Hash: ['hash', false], Dash: ['hash', false],
      }[d];
      if (stereo && order === 1) {
        bond.stereo = stereo[0];
        if (stereo[1]) { bond.a = B.id; bond.b = A.id; }
      }
      if (order === 2 && p.DoublePosition !== undefined) {
        const dp = String(p.DoublePosition);
        bond.pos = /Right/.test(dp) ? 1 : /Left/.test(dp) ? -1 : 0;
      }
      const col = colorOf(p.color);
      if (col) bond.color = col;
      out.bonds.push(bond);
    }

    for (const cv of pendingCurves) {
      const ring = [];
      for (const q of cv.pts) {
        const a = out.atoms.find(at => Math.hypot(at.x - q.x, at.y - q.y) < 0.5);
        if (!a) { ring.length = 0; break; }
        if (ring[ring.length - 1] !== a.id && ring[0] !== a.id) ring.push(a.id);
      }
      if (ring.length >= 3) out.fills.push({ id: nextId++, atoms: ring, color: cv.color || '#cfd6e4', layer: 'back' });
    }

    // 1本ずつの角括弧を、左右の組にまとめる
    squareBrackets.sort((a, b) => a.x0 - b.x0);
    const used = new Set();
    for (let i = 0; i < squareBrackets.length; i++) {
      if (used.has(i)) continue;
      const L = squareBrackets[i];
      for (let j = i + 1; j < squareBrackets.length; j++) {
        if (used.has(j)) continue;
        const R = squareBrackets[j];
        const overlap = Math.min(L.y1, R.y1) - Math.max(L.y0, R.y0);
        if (overlap > 0.5 * Math.min(L.y1 - L.y0, R.y1 - R.y0)) {
          out.brackets.push({ id: nextId++, p1: { x: L.x0, y: Math.min(L.y0, R.y0) }, p2: { x: R.x1, y: Math.max(L.y1, R.y1) } });
          used.add(i); used.add(j);
          break;
        }
      }
    }

    return { mol: out, nextId };
  }

  // ファイルの中身（ArrayBuffer）から読み込む。拡張子か先頭のバイトで形式を判断
  function load(buffer, filename = '') {
    const bytes = new Uint8Array(buffer);
    const head = String.fromCharCode(...bytes.slice(0, 8));
    const tree = head === 'VjCD0100'
      ? parseBinary(buffer)
      : parseXml(new TextDecoder('utf-8').decode(bytes));
    return toEditor(tree);
  }

  return { load, parseBinary, parseXml, toEditor };
})();

if (typeof module !== 'undefined') module.exports = CDX;

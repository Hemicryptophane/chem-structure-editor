// 分子式・分子量・精密質量の計算
// 原子量は ChemDraw と同じ系統の標準原子量（IUPAC 2007）を使う
(function () {
  const AVG = {
    H: 1.00794, He: 4.002602, Li: 6.941, Be: 9.012182, B: 10.811, C: 12.0107, N: 14.0067, O: 15.9994, F: 18.9984032, Ne: 20.1797,
    Na: 22.98976928, Mg: 24.305, Al: 26.9815386, Si: 28.0855, P: 30.973762, S: 32.065, Cl: 35.453, Ar: 39.948,
    K: 39.0983, Ca: 40.078, Ti: 47.867, V: 50.9415, Cr: 51.9961, Mn: 54.938045, Fe: 55.845, Co: 58.933195, Ni: 58.6934,
    Cu: 63.546, Zn: 65.38, Ga: 69.723, Ge: 72.64, As: 74.9216, Se: 78.96, Br: 79.904, Kr: 83.798, Rb: 85.4678, Sr: 87.62,
    Zr: 91.224, Mo: 95.96, Ru: 101.07, Rh: 102.9055, Pd: 106.42, Ag: 107.8682, Cd: 112.411, In: 114.818, Sn: 118.71,
    Sb: 121.76, Te: 127.6, I: 126.90447, Xe: 131.293, Cs: 132.9054519, Ba: 137.327, W: 183.84, Os: 190.23, Ir: 192.217,
    Pt: 195.084, Au: 196.966569, Hg: 200.59, Tl: 204.3833, Pb: 207.2, Bi: 208.9804,
  };
  // 最も多い同位体の質量（精密質量用）
  const MONO = {
    H: 1.00782503207, B: 11.0093054, C: 12, N: 14.0030740048, O: 15.99491461956, F: 18.99840322, Na: 22.9897692809,
    Mg: 23.985041700, Al: 26.98153863, Si: 27.9769265325, P: 30.97376163, S: 31.97207100, Cl: 34.96885268, K: 38.96370668,
    Ca: 39.96259098, Fe: 55.9349375, Cu: 62.9295975, Zn: 63.9291422, Se: 79.9165213, Br: 78.9183371, Pd: 105.903486,
    Ag: 106.905097, Sn: 119.9021947, I: 126.904473, Pt: 194.9647911, Li: 7.01600455, Ni: 57.9353429, Co: 58.9331950,
    Mn: 54.9380451, Cr: 51.9405075, Ti: 47.9479463, Ru: 101.9043493, Rh: 102.905504, Au: 196.9665687, Hg: 201.970643,
    Ge: 73.9211778, As: 74.9215965, Te: 129.9062244, Cs: 132.905451933, Ba: 137.9052472, Os: 191.9614807, Ir: 192.9629264,
  };
  // よく使う略号（置換基としての組成）
  const ABBR = {
    Me: 'CH3', Et: 'C2H5', Pr: 'C3H7', nPr: 'C3H7', iPr: 'C3H7', Bu: 'C4H9', nBu: 'C4H9', iBu: 'C4H9', sBu: 'C4H9', tBu: 'C4H9',
    Ph: 'C6H5', Bn: 'C7H7', Ac: 'C2H3O', Bz: 'C7H5O', Ts: 'C7H7O2S', Ms: 'CH3O2S', Tf: 'CF3O2S', Boc: 'C5H9O2', Cbz: 'C8H7O2',
    Fmoc: 'C15H11O2', TMS: 'C3H9Si', TES: 'C6H15Si', TBS: 'C6H15Si', TBDMS: 'C6H15Si', TIPS: 'C9H21Si', TBDPS: 'C16H19Si',
    PMB: 'C8H9O', MOM: 'C2H5O', THP: 'C5H9O', Piv: 'C5H9O', Cy: 'C6H11', Ns: 'C6H4NO4S', Tr: 'C19H15', Mes: 'C9H11',
  };
  const ELEMENTS = Object.keys(AVG);

  const addTo = (acc, el, n) => { acc[el] = (acc[el] || 0) + n; };
  // 組成式の文字列（CH3 など）を数える
  function parseSimple(f) {
    const acc = {};
    const re = /([A-Z][a-z]?)(\d*)/g;
    let m, used = 0;
    while ((m = re.exec(f))) { if (!m[0]) break; addTo(acc, m[1], m[2] ? +m[2] : 1); used += m[0].length; }
    return used === f.length ? acc : null;
  }
  // 略号ラベル（OMe, CO2Et, NHBoc など）を組成に分解する。分からなければ null
  const abbrKeys = Object.keys(ABBR).sort((a, b) => b.length - a.length);
  function parseLabel(label) {
    const acc = {};
    let i = 0;
    while (i < label.length) {
      let tok = null, comp = null;
      for (const k of abbrKeys) if (label.startsWith(k, i)) { tok = k; comp = parseSimple(ABBR[k]); break; }
      if (!tok) {
        const two = label.slice(i, i + 2), one = label[i];
        if (/^[A-Z][a-z]$/.test(two) && AVG[two]) { tok = two; comp = { [two]: 1 }; }
        else if (AVG[one]) { tok = one; comp = { [one]: 1 }; }
        else return null;
      }
      i += tok.length;
      const d = label.slice(i).match(/^\d+/);
      const mult = d ? +d[0] : 1;
      if (d) i += d[0].length;
      for (const [el, n] of Object.entries(comp)) addTo(acc, el, n * mult);
    }
    return acc;
  }

  // atoms: [{el, charge}], hOf(atom) → 暗黙の H の数
  function compute(atoms, hOf) {
    const acc = {};
    let charge = 0, unknown = [];
    for (const a of atoms) {
      charge += a.charge || 0;
      if (AVG[a.el]) addTo(acc, a.el, 1);
      else {
        const comp = parseLabel(a.el);
        if (!comp) { unknown.push(a.el); continue; }
        for (const [el, n] of Object.entries(comp)) addTo(acc, el, n);
      }
      const h = hOf(a);
      if (h) addTo(acc, 'H', h);
    }
    // ヒル式の順（C, H, 残りはアルファベット順。C がなければ全部アルファベット順）
    const els = Object.keys(acc).filter(e => acc[e] > 0);
    els.sort((a, b) => a.localeCompare(b));
    if (acc.C) { els.splice(els.indexOf('C'), 1); els.unshift('C'); if (acc.H) { els.splice(els.indexOf('H'), 1); els.splice(1, 0, 'H'); } }
    const parts = els.map(e => [e, acc[e]]);
    let mw = 0, mono = 0, monoOk = true;
    for (const [e, n] of parts) { mw += AVG[e] * n; if (MONO[e] === undefined) monoOk = false; else mono += MONO[e] * n; }
    // 精密質量は電子の質量を差し引く（陽イオン）／足す（陰イオン）
    const exact = monoOk ? mono - charge * 0.00054857990946 : null;
    return { parts, charge, mw, exact, unknown };
  }

  window.Formula = { compute, parseLabel };
  if (typeof module !== 'undefined') module.exports = window.Formula;
})();

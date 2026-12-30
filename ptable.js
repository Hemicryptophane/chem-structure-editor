// =========================================================
// 周期表から元素を選ぶ（PeriodicTable.open(押したボタン, 選んだときの処理)）
// =========================================================
const PeriodicTable = (() => {
  // [記号, 周期, 族]（ランタノイドは周期 8、アクチノイドは周期 9 の行に並べる）
  const SYM = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
    'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu ' +
    'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr ' +
    'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');
  const pos = z => {
    if (z === 1) return [1, 1];
    if (z === 2) return [1, 18];
    const starts = [[3, 2], [11, 3], [19, 4], [37, 5], [55, 6], [87, 7]];
    let [s, per] = starts.filter(([a]) => z >= a).pop();
    const i = z - s;
    if (per <= 3) return [per, i < 2 ? i + 1 : i + 11];
    if (per <= 5) return [per, i + 1];
    // 周期 6・7: f ブロックは下の行へ
    if (i < 2) return [per, i + 1];
    if (i < 17) return [per + 2, i + 1];          // La–Lu / Ac–Lr（3 族から並べる）
    return [per, i - 14 + 1];
  };
  const CAT = z => {
    const s = SYM[z - 1];
    if (['H', 'C', 'N', 'O', 'P', 'S', 'Se'].includes(s)) return 'nm';
    if (['F', 'Cl', 'Br', 'I', 'At', 'Ts'].includes(s)) return 'hal';
    if (['He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn', 'Og'].includes(s)) return 'ng';
    if (['B', 'Si', 'Ge', 'As', 'Sb', 'Te'].includes(s)) return 'md';
    if (['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr'].includes(s)) return 'alk';
    if (['Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Ra'].includes(s)) return 'ae';
    if ((z >= 57 && z <= 71) || (z >= 89 && z <= 103)) return 'f';
    if (['Al', 'Ga', 'In', 'Sn', 'Tl', 'Pb', 'Bi', 'Po', 'Nh', 'Fl', 'Mc', 'Lv'].includes(s)) return 'pm';
    return 'tm';
  };
  let pop = null, onPick = null, anchor = null;
  const close = () => { if (pop) pop.hidden = true; anchor = null; };
  function build() {
    pop = document.createElement('div');
    pop.className = 'pt-pop';
    pop.hidden = true;
    const grid = document.createElement('div');
    grid.className = 'pt-grid';
    SYM.forEach((s, k) => {
      const z = k + 1;
      if (z > 86) return;   // 第 7 周期（Fr 以降）は出さない
      const [r, c] = pos(z);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pt-cell pt-' + CAT(z);
      b.style.gridRow = r === 8 ? 8 : r;   // ランタノイドは少しあけて 8 行目
      b.style.gridColumn = c;
      b.dataset.el = s;
      b.title = `${z} ${s}`;
      b.innerHTML = `<small>${z}</small>${s}`;
      grid.appendChild(b);
    });
    const gap = document.createElement('div');
    gap.className = 'pt-gap';
    gap.style.gridRow = 7;
    grid.appendChild(gap);
    pop.appendChild(grid);
    const hint = document.createElement('div');
    hint.className = 'pt-hint';
    hint.textContent = '元素を押すと、その元素のツールになります（原子をクリックで置き換え・空白をクリックで追加）';
    pop.appendChild(hint);
    document.body.appendChild(pop);
    pop.addEventListener('mousedown', e => e.preventDefault());
    pop.addEventListener('click', e => {
      const c = e.target.closest('.pt-cell');
      if (!c) return;
      const fn = onPick;
      close();
      if (fn) fn(c.dataset.el);
    });
    document.addEventListener('pointerdown', e => {
      if (!pop.hidden && !pop.contains(e.target) && !(anchor && anchor.contains(e.target))) close();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) close(); });
  }
  function open(anchorEl, current, fn) {
    if (!pop) build();
    if (!pop.hidden && anchor === anchorEl) { close(); return; }
    anchor = anchorEl;
    onPick = fn;
    for (const c of pop.querySelectorAll('.pt-cell')) c.classList.toggle('active', c.dataset.el === current);
    pop.hidden = false;
    const r = anchorEl.getBoundingClientRect();
    const w = pop.offsetWidth;
    let x = r.left;
    if (x + w > window.innerWidth - 8) x = Math.max(8, window.innerWidth - w - 8);
    pop.style.left = x + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
  }
  return { open, close, symbols: SYM };
})();

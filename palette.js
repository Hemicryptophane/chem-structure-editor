// =========================================================
// カラーパレット（マテリアルデザインの色: 19 色相 × 10 段階 + 鮮やかな色 16 色相 × 4 段階）
// ColorPalette.open(押したボタン, いまの色, 選んだときの処理)
// 色を押しても入力欄のカーソルが外れないので、文字を選んだまま色を変えられる
// =========================================================
const ColorPalette = (() => {
  const MAIN = [
    ['赤', 'ffebee ffcdd2 ef9a9a e57373 ef5350 f44336 e53935 d32f2f c62828 b71c1c', 'ff8a80 ff5252 ff1744 d50000'],
    ['ピンク', 'fce4ec f8bbd0 f48fb1 f06292 ec407a e91e63 d81b60 c2185b ad1457 880e4f', 'ff80ab ff4081 f50057 c51162'],
    ['紫', 'f3e5f5 e1bee7 ce93d8 ba68c8 ab47bc 9c27b0 8e24aa 7b1fa2 6a1b9a 4a148c', 'ea80fc e040fb d500f9 aa00ff'],
    ['濃い紫', 'ede7f6 d1c4e9 b39ddb 9575cd 7e57c2 673ab7 5e35b1 512da8 4527a0 311b92', 'b388ff 7c4dff 651fff 6200ea'],
    ['藍', 'e8eaf6 c5cae9 9fa8da 7986cb 5c6bc0 3f51b5 3949ab 303f9f 283593 1a237e', '8c9eff 536dfe 3d5afe 304ffe'],
    ['青', 'e3f2fd bbdefb 90caf9 64b5f6 42a5f5 2196f3 1e88e5 1976d2 1565c0 0d47a1', '82b1ff 448aff 2979ff 2962ff'],
    ['水色', 'e1f5fe b3e5fc 81d4fa 4fc3f7 29b6f6 03a9f4 039be5 0288d1 0277bd 01579b', '80d8ff 40c4ff 00b0ff 0091ea'],
    ['シアン', 'e0f7fa b2ebf2 80deea 4dd0e1 26c6da 00bcd4 00acc1 0097a7 00838f 006064', '84ffff 18ffff 00e5ff 00b8d4'],
    ['青緑', 'e0f2f1 b2dfdb 80cbc4 4db6ac 26a69a 009688 00897b 00796b 00695c 004d40', 'a7ffeb 64ffda 1de9b6 00bfa5'],
    ['緑', 'e8f5e9 c8e6c9 a5d6a7 81c784 66bb6a 4caf50 43a047 388e3c 2e7d32 1b5e20', 'b9f6ca 69f0ae 00e676 00c853'],
    ['黄緑', 'f1f8e9 dcedc8 c5e1a5 aed581 9ccc65 8bc34a 7cb342 689f38 558b2f 33691e', 'ccff90 b2ff59 76ff03 64dd17'],
    ['ライム', 'f9fbe7 f0f4c3 e6ee9c dce775 d4e157 cddc39 c0ca33 afb42b 9e9d24 827717', 'f4ff81 eeff41 c6ff00 aeea00'],
    ['黄', 'fffde7 fff9c4 fff59d fff176 ffee58 ffeb3b fdd835 fbc02d f9a825 f57f17', 'ffff8d ffff00 ffea00 ffd600'],
    ['琥珀', 'fff8e1 ffecb3 ffe082 ffd54f ffca28 ffc107 ffb300 ffa000 ff8f00 ff6f00', 'ffe57f ffd740 ffc400 ffab00'],
    ['オレンジ', 'fff3e0 ffe0b2 ffcc80 ffb74d ffa726 ff9800 fb8c00 f57c00 ef6c00 e65100', 'ffd180 ffab40 ff9100 ff6d00'],
    ['濃いオレンジ', 'fbe9e7 ffccbc ffab91 ff8a65 ff7043 ff5722 f4511e e64a19 d84315 bf360c', 'ff9e80 ff6e40 ff3d00 dd2c00'],
    ['茶', 'efebe9 d7ccc8 bcaaa4 a1887f 8d6e63 795548 6d4c41 5d4037 4e342e 3e2723', ''],
    ['灰色', 'fafafa f5f5f5 eeeeee e0e0e0 bdbdbd 9e9e9e 757575 616161 424242 212121', ''],
    ['青灰色', 'eceff1 cfd8dc b0bec5 90a4ae 78909c 607d8b 546e7a 455a64 37474f 263238', ''],
  ].map(([name, s, a]) => ({ name, shades: s.split(' ').map(x => '#' + x), accents: a ? a.split(' ').map(x => '#' + x) : [] }));
  const LEVELS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'];
  const ALEVELS = ['A100', 'A200', 'A400', 'A700'];

  let pop = null, onPick = null, anchor = null;
  const close = () => { if (pop) pop.hidden = true; anchor = null; };

  function cell(color, title, parent) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cp-cell';
    b.style.background = color;
    b.dataset.color = color;
    b.title = `${title}  ${color}`;
    parent.appendChild(b);
    return b;
  }

  function build() {
    pop = document.createElement('div');
    pop.className = 'cp-pop';
    pop.hidden = true;
    const grid = document.createElement('div');
    grid.className = 'cp-grid';
    grid.style.gridTemplateColumns = `repeat(${MAIN.length}, 1fr)`;
    for (let r = 0; r < 10; r++) for (const h of MAIN) cell(h.shades[r], `${h.name} ${LEVELS[r]}`, grid);
    for (let r = 0; r < 4; r++) for (const h of MAIN) {
      if (h.accents.length) cell(h.accents[r], `${h.name} ${ALEVELS[r]}（鮮やか）`, grid);
      else grid.appendChild(document.createElement('span'));
    }
    const foot = document.createElement('div');
    foot.className = 'cp-foot';
    cell('#000000', '黒', foot).classList.add('cp-bw');
    cell('#ffffff', '白', foot).classList.add('cp-bw');
    const cur = document.createElement('span');
    cur.className = 'cp-cur';
    foot.appendChild(cur);
    const more = document.createElement('label');
    more.className = 'cp-more';
    more.innerHTML = 'その他の色…<input type="color">';
    foot.appendChild(more);
    pop.append(grid, foot);
    document.body.appendChild(pop);
    // 押しても入力中の文字のカーソルが外れないようにする
    pop.addEventListener('mousedown', e => { if (!e.target.closest('.cp-more')) e.preventDefault(); });
    pop.addEventListener('click', e => {
      const c = e.target.closest('.cp-cell');
      if (!c) return;
      const fn = onPick;
      close();
      if (fn) fn(c.dataset.color);
    });
    const inp = more.querySelector('input');
    inp.addEventListener('input', () => { if (onPick) onPick(inp.value, true); });
    inp.addEventListener('change', () => { const fn = onPick; close(); if (fn) fn(inp.value); });
    document.addEventListener('pointerdown', e => {
      if (!pop.hidden && !pop.contains(e.target) && !(anchor && anchor.contains(e.target))) close();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) close(); });
  }

  // onPickFn(color, preview): preview が true のときは「その他の色」で選んでいる途中
  function open(anchorEl, current, onPickFn) {
    if (!pop) build();
    if (!pop.hidden && anchor === anchorEl) { close(); return; }
    anchor = anchorEl;
    onPick = onPickFn;
    const cur = (current || '').toLowerCase();
    for (const c of pop.querySelectorAll('.cp-cell')) c.classList.toggle('active', c.dataset.color === cur);
    pop.querySelector('.cp-cur').textContent = cur ? `いまの色: ${cur}` : '';
    pop.querySelector('.cp-more input').value = /^#[0-9a-f]{6}$/.test(cur) ? cur : '#000000';
    pop.hidden = false;
    const r = anchorEl.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let x = r.left, y = r.bottom + 6;
    if (x + w > window.innerWidth - 8) x = Math.max(8, window.innerWidth - w - 8);
    if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 6);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  return { open, close, isOpen: () => !!pop && !pop.hidden, contains: el => !!pop && pop.contains(el) };
})();

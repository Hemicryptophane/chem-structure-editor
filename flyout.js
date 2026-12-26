// ツールバーの「まとめボタン」（ChemDraw のパレットのようなもの）
// .flyout の中のボタンを小さなメニューにしまい、表には最後に使った 1 つだけを出す。
// 表のボタンを押すとそのツール、右下の ▾ を押すと種類の一覧が開く。
(() => {
  const all = [];
  for (const box of document.querySelectorAll('.flyout')) {
    const items = [...box.children];
    const menu = document.createElement('div');
    menu.className = 'fly-menu';
    menu.hidden = true;
    const face = document.createElement('button');
    face.type = 'button';
    face.className = 'fly-face';
    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = 'fly-caret';
    const group = (box.getAttribute('title') || '').replace(/（.*/, '');
    const names = items.map(b => b.dataset.name || (b.title || '').replace(/[（(].*$/, '').replace(/^.*?:\s*/, '')).filter(Boolean);
    caret.title = `${group}の一覧を開く\n・${names.join('\n・')}`;
    caret.textContent = '▾';
    box.removeAttribute('title');
    for (const b of items) menu.appendChild(b);
    box.append(face, caret, menu);
    let current = items.find(b => b.dataset.default) || items[0];
    const show = () => {
      face.innerHTML = current.innerHTML;
      if (current.classList.contains('swatch')) {
        // 色のまとめボタン: 表のボタンも今の色の丸にする
        face.classList.add('swatch');
        face.style.background = current.dataset.color;
      }
      face.title = `【${group}】いまは「${current.dataset.name || current.title}」\n右下の ▾ を押すと、次から選べます:\n・${names.join('\n・')}`;
      face.classList.toggle('active', items.some(b => b.classList.contains('active')));
    };
    const close = () => { menu.hidden = true; box.classList.remove('open'); };
    face.addEventListener('click', () => current.click());
    caret.addEventListener('click', e => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      all.forEach(f => f.close());
      if (willOpen) {
        menu.hidden = false; box.classList.add('open');
        // 画面の右端からはみ出すときは右寄せで開く
        menu.style.left = ''; menu.style.right = '';
        if (menu.getBoundingClientRect().right > window.innerWidth - 8) { menu.style.left = 'auto'; menu.style.right = '0'; }
      }
    });
    face.addEventListener('contextmenu', e => { e.preventDefault(); caret.click(); });
    for (const b of items) {
      b.addEventListener('click', () => { current = b; show(); close(); });
      new MutationObserver(show).observe(b, { attributes: true, attributeFilter: ['class'] });
    }
    show();
    all.push({ close });
  }
  document.addEventListener('click', e => { if (!e.target.closest('.flyout')) all.forEach(f => f.close()); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') all.forEach(f => f.close()); });
})();

// ツールバーのボタンにマウスを乗せたとき、すぐに説明を出す（ブラウザ標準の説明は出るのが遅いので）
(() => {
  const tip = document.createElement('div');
  tip.className = 'tb-tip';
  tip.hidden = true;
  document.body.appendChild(tip);
  let cur = null;
  const hide = () => { tip.hidden = true; cur = null; };
  document.addEventListener('mouseover', e => {
    const t = e.target.closest('.toolbar [title], .toolbar [data-tip]');
    if (!t) { if (cur) hide(); return; }
    if (t === cur) return;
    if (t.hasAttribute('title')) { t.dataset.tip = t.getAttribute('title'); t.removeAttribute('title'); }
    const text = t.dataset.tip;
    if (!text) return;
    cur = t;
    tip.textContent = text;
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    const w = tip.offsetWidth;
    tip.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px';
    tip.style.top = (r.bottom + 6) + 'px';
  });
  document.addEventListener('mousedown', hide);
  document.addEventListener('scroll', hide, true);
})();

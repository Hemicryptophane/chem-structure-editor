// ツールバーの「まとめボタン」（ChemDraw のパレットのようなもの）
// .flyout の中のボタンを小さなメニューにしまい、表には最後に使った 1 つだけを出す。
// 表のボタンを押すとそのツール、右下の ▾ を押すと種類の一覧が開く。
// スマホなど狭い画面: ツールバーが横スクロールになるので、メニューは画面に固定して開く
window.isNarrow = () => window.matchMedia('(max-width: 760px)').matches;
window.lastPointerTouch = false;
document.addEventListener('pointerdown', e => { window.lastPointerTouch = e.pointerType === 'touch'; }, true);
// iPhone（Safari・Chrome）では、横スクロールするツールバーの中に置いたメニューが
// position: fixed でも切り取られてしまうので、狭い画面では開くときに body 直下へ移す
window.placeMenu = (menu, anchor) => {
  menu.style.left = ''; menu.style.right = ''; menu.style.top = '';
  if (!window.isNarrow()) {
    if (menu._home) { menu._home.appendChild(menu); menu._home = null; }
    return false;
  }
  if (!menu._home) {
    const home = menu.parentNode;
    const portal = document.createElement('div');
    portal.className = 'toolbar fly-portal';
    const inner = document.createElement('div');
    inner.className = home.className;   // .palette-fly などの見た目をそのまま使う
    portal.appendChild(inner);
    document.body.appendChild(portal);
    inner.appendChild(menu);
    menu._home = home;
  }
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.top = (r.bottom + 4) + 'px';
  menu.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left)) + 'px';
  menu.style.right = 'auto';
  return true;
};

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
    for (const b of items) {
      menu.appendChild(b);
      // スマホでは一覧のボタンの下に名前を出す（CSS の ::after で表示）
      if (!b.classList.contains('swatch')) b.dataset.label = b.dataset.name || (b.title || '').replace(/^.*?:\s*/, '').replace(/[（(].*$/, '');
    }
    box.append(face, caret, menu);
    let current = items.find(b => b.dataset.default) || items[0];
    const fixedFace = box.dataset.face;   // 表のボタンを決まった文字にする（例: 整列）
    const iconItem = box.dataset.icon && items.find(b => b.matches(box.dataset.icon));   // 表のアイコンをいつも同じボタンの絵にする（例: 記号は ℃）
    const show = () => {
      if (fixedFace) face.textContent = fixedFace;
      else face.innerHTML = (iconItem || current).innerHTML;
      if (current.classList.contains('swatch')) {
        // 色のまとめボタン: 表のボタンも今の色の丸にする
        face.classList.add('swatch');
        face.style.background = current.dataset.color;
      }
      face.title = `【${group}】いまは「${current.dataset.name || current.title}」\n右下の ▾ を押すと、次から選べます:\n・${names.join('\n・')}`;
      face.classList.toggle('active', items.some(b => b.classList.contains('active')));
    };
    const close = () => { menu.hidden = true; box.classList.remove('open'); };
    face.addEventListener('click', () => {
      // 指で操作しているとき: 選択中のボタンをもう一度タップすると一覧が開く（▾ が小さくて押しにくいため）
      if (window.lastPointerTouch && face.classList.contains('active') && menu.hidden) { caret.click(); return; }
      if (fixedFace) { caret.click(); return; }   // 文字のボタンは押すと一覧を開く
      current.click();
    });
    caret.addEventListener('click', e => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      all.forEach(f => f.close());
      if (willOpen) {
        menu.hidden = false; box.classList.add('open');
        // 画面の右端からはみ出すときは右寄せで開く
        if (window.placeMenu(menu, box)) return;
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
  // ツールバーを横にスクロールしたら開いているメニューを閉じる（位置がずれるため）
  for (const row of document.querySelectorAll('.tb-row')) row.addEventListener('scroll', () => all.forEach(f => f.close()), { passive: true });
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
    if (window.lastPointerTouch) { if (cur) hide(); return; }   // 指でタップしたときは説明を出さない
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

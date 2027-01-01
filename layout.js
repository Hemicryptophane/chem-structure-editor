// ツールバーの縦並び／横並びの切り替え（MolDraw のように描画ツールを左に縦に並べる）
// 縦並びでは 2 段目（結合・環・クラスター・立体・矢印・塗り・色・マス目）を画面左の列へ移す。
// ボタンそのものを移すだけなので、押したときの動きは横並びと同じ。選んだ形は次に開いたときも残る。
(() => {
  const KEY = 'borondraw-toolbar-layout';
  const btn = document.getElementById('layout-btn');
  const rows = document.querySelectorAll('.tb-row');
  if (!btn || rows.length < 2) return;
  const row1 = rows[0], row2 = rows[1];
  const side = document.createElement('aside');
  side.className = 'toolbar side-bar';
  side.setAttribute('aria-label', '描画ツール');
  side.hidden = true;
  document.querySelector('header.toolbar').after(side);
  let vertical = false;
  const apply = want => {
    // スマホの幅では縦並びにしない（横スクロールのツールバーのまま）
    const v = want && !window.isNarrow();
    if (v === vertical) return;
    vertical = v;
    document.querySelectorAll('.fly-menu').forEach(m => { m.hidden = true; });
    document.querySelectorAll('.flyout.open').forEach(f => f.classList.remove('open'));
    if (v) {
      for (const g of [...row2.querySelectorAll(':scope > .group')]) side.appendChild(g);
    } else {
      for (const g of [...side.children]) row2.appendChild(g);
    }
    side.hidden = !v;
    row2.hidden = v;
    document.body.classList.toggle('vertical-tools', v);
    btn.classList.toggle('active', v);
    btn.title = v ? '横並びにする（描画ツールを上に戻す）' : '縦並びにする（描画ツールを左に縦に並べる）';
    window.dispatchEvent(new Event('resize'));
  };
  const saved = () => localStorage.getItem(KEY) === 'vertical';
  btn.addEventListener('click', () => {
    const next = !vertical;
    localStorage.setItem(KEY, next ? 'vertical' : 'horizontal');
    apply(next);
  });
  window.addEventListener('resize', () => { if (vertical !== (saved() && !window.isNarrow())) apply(saved()); });
  apply(saved());
})();

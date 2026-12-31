// 画像の書き出し（PNG・JPEG・TIFF・PDF・SVG）
// app.js から ExportImg.init({ getCleanSvg, showToast, baseName }) で使う
(function () {
  let ctx = null;

  // ---- ダウンロード ----
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  // ---- SVG → canvas ----
  function svgToCanvas(svgText, wPt, hPt, dpi, background) {
    return new Promise((resolve, reject) => {
      const k = dpi / 72;
      const W = Math.max(1, Math.round(wPt * k)), H = Math.max(1, Math.round(hPt * k));
      const img = new Image();
      const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const g = c.getContext('2d');
        if (background) { g.fillStyle = background; g.fillRect(0, 0, W, H); }
        g.drawImage(img, 0, 0, W, H);
        URL.revokeObjectURL(url);
        resolve(c);
      };
      img.onerror = e => { URL.revokeObjectURL(url); reject(new Error('画像に変換できませんでした')); };
      img.src = url;
    });
  }

  // ---- PNG に解像度（dpi）を書き込む（pHYs チャンク） ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function pngWithDpi(buf, dpi) {
    const src = new Uint8Array(buf);
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // 'pHYs'
    dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    const ihdrEnd = 8 + 25; // シグネチャ 8 + IHDR 25
    const out = new Uint8Array(src.length + 21);
    out.set(src.subarray(0, ihdrEnd), 0);
    out.set(chunk, ihdrEnd);
    out.set(src.subarray(ihdrEnd), ihdrEnd + 21);
    return out;
  }

  // ---- TIFF（無圧縮 RGB、背景白、dpi 付き） ----
  function canvasToTiff(c, dpi) {
    const W = c.width, H = c.height;
    const px = c.getContext('2d').getImageData(0, 0, W, H).data;
    const n = 11, ifdSize = 2 + n * 12 + 4;
    const bpsOff = 8 + ifdSize, resOff = bpsOff + 6, dataOff = resOff + 16;
    const total = dataOff + W * H * 3;
    const buf = new ArrayBuffer(total), dv = new DataView(buf), u8 = new Uint8Array(buf);
    u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true);
    let p = 8;
    dv.setUint16(p, n, true); p += 2;
    const tag = (t, type, count, value) => {
      dv.setUint16(p, t, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true);
      if (type === 3 && count === 1) dv.setUint16(p + 8, value, true); else dv.setUint32(p + 8, value, true);
      p += 12;
    };
    tag(256, 4, 1, W);            // 幅
    tag(257, 4, 1, H);            // 高さ
    tag(258, 3, 3, bpsOff);       // 8,8,8 bit
    tag(259, 3, 1, 1);            // 無圧縮
    tag(262, 3, 1, 2);            // RGB
    tag(273, 4, 1, dataOff);      // 画素データの位置
    tag(277, 3, 1, 3);            // 3 チャンネル
    tag(278, 4, 1, H);            // 1 ストリップ
    tag(279, 4, 1, W * H * 3);
    tag(282, 5, 1, resOff);       // 横の解像度
    tag(283, 5, 1, resOff + 8);   // 縦の解像度
    dv.setUint32(p, 0, true);
    // ResolutionUnit (296) は既定値 2 = inch なので省略
    dv.setUint16(bpsOff, 8, true); dv.setUint16(bpsOff + 2, 8, true); dv.setUint16(bpsOff + 4, 8, true);
    dv.setUint32(resOff, dpi, true); dv.setUint32(resOff + 4, 1, true);
    dv.setUint32(resOff + 8, dpi, true); dv.setUint32(resOff + 12, 1, true);
    let q = dataOff;
    for (let i = 0; i < W * H; i++) {
      const a = px[i * 4 + 3] / 255;
      u8[q++] = Math.round(px[i * 4] * a + 255 * (1 - a));
      u8[q++] = Math.round(px[i * 4 + 1] * a + 255 * (1 - a));
      u8[q++] = Math.round(px[i * 4 + 2] * a + 255 * (1 - a));
    }
    return new Blob([buf], { type: 'image/tiff' });
  }

  // ---- PDF（ベクター。jsPDF + svg2pdf.js を初回だけ読み込む） ----
  let libsPromise = null;
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src + ' を読み込めませんでした')); document.head.appendChild(s); });
  }
  function loadPdfLibs() {
    if (!libsPromise) libsPromise = loadScript('vendor/jspdf.umd.min.js').then(() => loadScript('vendor/svg2pdf.umd.min.js'));
    return libsPromise;
  }
  async function toPdf(svgEl, wPt, hPt) {
    await loadPdfLibs();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: [wPt, hPt], orientation: wPt > hPt ? 'landscape' : 'portrait', compress: true });
    // PDF の標準フォント（Helvetica = Arial と同じ字形）で書く。− は - に
    for (const t of svgEl.querySelectorAll('text, tspan')) {
      t.setAttribute('font-family', 'helvetica');
      for (const node of t.childNodes) if (node.nodeType === 3) node.textContent = node.textContent.replace(/\u2212/g, '-');
    }
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
    holder.appendChild(svgEl);
    document.body.appendChild(holder);
    try {
      await doc.svg(svgEl, { x: 0, y: 0, width: wPt, height: hPt });
    } finally { holder.remove(); }
    return doc.output('blob');
  }

  async function run(format, dpi) {
    const got = ctx.getCleanSvg();
    if (!got) { ctx.showToast('書き出すものがありません'); return; }
    const { svgEl, wPt, hPt } = got;
    const name = ctx.baseName();
    const svgText = new XMLSerializer().serializeToString(svgEl);
    try {
      if (format === 'svg') {
        download(new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + svgText], { type: 'image/svg+xml' }), name + '.svg');
      } else if (format === 'pdf') {
        download(await toPdf(svgEl, wPt, hPt), name + '.pdf');
      } else {
        const bg = format === 'png' ? null : '#ffffff';
        const c = await svgToCanvas(svgText, wPt, hPt, dpi, bg);
        if (format === 'png') {
          const blob = await new Promise(r => c.toBlob(r, 'image/png'));
          download(new Blob([pngWithDpi(await blob.arrayBuffer(), dpi)], { type: 'image/png' }), name + '.png');
        } else if (format === 'jpeg') {
          const jb = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95))).arrayBuffer());
          // JFIF ヘッダーに dpi を書き込む
          if (jb[6] === 0x4a && jb[7] === 0x46 && jb[8] === 0x49 && jb[9] === 0x46) {
            jb[13] = 1; jb[14] = dpi >> 8; jb[15] = dpi & 0xff; jb[16] = dpi >> 8; jb[17] = dpi & 0xff;
          }
          download(new Blob([jb], { type: 'image/jpeg' }), name + '.jpg');
        } else if (format === 'tiff') {
          download(canvasToTiff(c, dpi), name + '.tif');
        }
      }
      const ext = { svg: 'svg', pdf: 'pdf', png: 'png', jpeg: 'jpg', tiff: 'tif' }[format];
      ctx.showToast(`「${name}.${ext}」をダウンロードしました`);
    } catch (e) {
      console.error(e);
      ctx.showToast('書き出せませんでした: ' + e.message);
    }
  }

  window.ExportImg = { init: c => { ctx = c; }, run, pngWithDpi, canvasToTiff, svgToCanvas };
})();

/**
 * 去掉卡背 SVG 内嵌的动画 <style>，得到完整画质的静态快照（used for 缩略图 / reduced-motion 背景）。
 * @param {string} svg
 */
export function staticBackSvg(svg) {
  return svg.replace(/<style>[\s\S]*?<\/style>/g, '');
}

/**
 * 把清单里的卡背 SVG 与系列牌面底色策略注入为 <style>，菜单缩略图与牌面共用。
 * 牌桌/菜单预览走 background-image：完整 SVG 带动画时会逐帧重栅格化（20 张实测掉到 ~20fps），
 * 所以带 `lightSvg` 的牌背在正常模式用单层轻量动画 SVG（约 57fps）；reduced-motion 用完整静态快照。
 * 内联单卡（商店详情/奖励附图）继续用完整 svg（自带 prefers-reduced-motion 静止规则）。
 * @param {Document} doc
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 */
export function injectLookCss(doc, manifests) {
  const existing = doc.getElementById('mm-look-css');
  if (existing) existing.remove();
  const view = doc.defaultView;
  const motionQuery = view && typeof view.matchMedia === 'function' ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = Boolean(motionQuery && motionQuery.matches);
  let css = '';
  for (const [k, b] of Object.entries(manifests.backs)) {
    const svg = (!reduced && b.lightSvg) ? b.lightSvg : staticBackSvg(b.svg);
    const uri = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    css += '[data-back="' + k + '"] .face.back{background-image:' + uri + '}\n';
    css += '.prev-b-' + k + '{background-image:' + uri + '}\n';
  }
  if (motionQuery && typeof motionQuery.addEventListener === 'function' && !doc.__mmLookMotionBound) {
    doc.__mmLookMotionBound = true;
    motionQuery.addEventListener('change', () => injectLookCss(doc, manifests));
  }
  for (const [k, s] of Object.entries(manifests.series)) {
    const bg = 'background:linear-gradient(160deg,' + s.bg.from + ',' + s.bg.to + ')';
    if (s.border && s.kind === 'icon') {
      css += 'body[data-theme="' + k + '"] .face.front{' + bg + ';border-color:' + s.border + '}\n';
    } else {
      css += 'body[data-theme="' + k + '"] .face.front{' + bg + '}\n';
      if (s.border) css += 'body[data-theme="' + k + '"] .face.front::before{border-color:' + s.border + '}\n';
    }
  }
  const st = doc.createElement('style');
  st.id = 'mm-look-css';
  st.textContent = css;
  doc.head.appendChild(st);
}

/**
 * 应用当前系列/卡背到 body（系列底色/正面外观 + 卡背/背面外观 + 强调色）。
 * @param {Document} doc
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ series: string, back: string }} selection
 */
export function applyLook(doc, manifests, selection) {
  const body = doc.body;
  body.dataset.back = selection.back;
  body.dataset.theme = selection.series;
  const series = manifests.series[selection.series];
  const back = manifests.backs[selection.back];
  const frontFrame = (series && series.cardFrame) || '';
  const backFrame = (back && back.cardFrame) || '';
  if (frontFrame) body.dataset.cardFrontFrame = frontFrame;
  else delete body.dataset.cardFrontFrame;
  if (backFrame) body.dataset.cardBackFrame = backFrame;
  else delete body.dataset.cardBackFrame;
  const accent = (series && series.accent) || '#0e7c66';
  body.style.setProperty('--accent', accent);
}

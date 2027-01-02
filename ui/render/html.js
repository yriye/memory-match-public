/**
 * HTML 转义（昵称/文案入 innerHTML 前统一转义，照搬 demo esc）。
 * @param {unknown} value
 * @returns {string}
 */
export function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c] || c);
}

let svgSeq = 0;
/**
 * 内联注入 SVG 前给 id 与 url(#id)/href="#id" 加唯一后缀：同一卡背会同时出现在隐藏图鉴、
 * 商店缩略图与详情层，重复 id 会解析到 display:none 子树里的定义，导致渐变/遮罩/滤镜失效。
 * @param {string} svg
 * @returns {string}
 */
export function inlineSvg(svg) {
  const suffix = 'i' + (++svgSeq);
  const ids = new Set();
  const marked = String(svg).replace(/\bid="([^"]+)"/g, (m, id) => { ids.add(id); return 'id="' + id + '-' + suffix + '"'; });
  if (!ids.size) return marked;
  return marked
    .replace(/url\(#([^)]+)\)/g, (m, id) => (ids.has(id) ? 'url(#' + id + '-' + suffix + ')' : m))
    .replace(/((?:xlink:)?href)="#([^"]+)"/g, (m, attr, id) => (ids.has(id) ? attr + '="#' + id + '-' + suffix + '"' : m));
}

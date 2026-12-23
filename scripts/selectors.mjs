// selectors.mjs — 选择器扩展：CSS 之外再支持 text=<精确文本>
// React 应用里大量控件是没有 class 的 span/div（如 antd 弹层底部的「清空 / 取消 / 确定」），CSS 够不着；
// 2026-12-23 在小豆芽 4.2.47 的账号搜索弹层实测后加。匹配规则：元素「自身」的文本节点（trim 后拼接）全等于该文本，
// 取 DOM 顺序里第一个可见的；不穿透 shadow DOM（闭合阴影根里的内容仍要用 ax 或坐标）。

export const TEXT_PREFIX = 'text=';

/** 'text=清空' → true；'text='（空文本）与普通 CSS → false */
export function isTextSelector(sel) {
  return typeof sel === 'string' && sel.startsWith(TEXT_PREFIX) && sel.length > TEXT_PREFIX.length;
}

/** 取出 text= 后面的文本 */
export function textOf(sel) {
  return sel.slice(TEXT_PREFIX.length);
}

/** 定位并滚到视口中间，返回元素中心坐标 → { x, y }；CSS 路径（未命中时报「选择器未命中: <选择器>」） */
export function locateByCss(sel) {
  return `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error(${JSON.stringify(`选择器未命中: ${sel}`)}); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2)}; })()`;
}

// 在页面里执行（经 String() 注入 eval）：按元素自身文本节点精确匹配，返回第一个可见元素。
// 只用全局的 document / getComputedStyle，便于单测里替换成假 DOM。
export function pickByText(want) {
  const ownText = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('');
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const hits = [];
  let hidden = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (ownText(el) !== want) continue;
    if (visible(el)) hits.push(el);
    else hidden += 1;
  }
  if (!hits.length) {
    throw new Error(`找不到文本为「${want}」的可见元素${hidden ? `（另有 ${hidden} 个不可见的同名元素）` : ''}`);
  }
  return { el: hits[0], matches: hits.length };
}

const INJECT = `(${pickByText.toString()})`;

/** 统一入口：CSS 或 text= 都给出定位表达式 → { x, y, matches?, tag? } */
export function locateExpression(sel) {
  return isTextSelector(sel) ? locateByText(sel) : locateByCss(sel);
}

/** text= 路径的真实点击定位 → { x, y, matches, tag } */
export function locateByText(sel) {
  return `(() => { const { el, matches } = ${INJECT}(${JSON.stringify(textOf(sel))}); el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), matches, tag: el.tagName.toLowerCase() }; })()`;
}

/** text= 路径的 JS 点击（el.click()）→ { clicked: true, matches, tag }；两种后端都能用（只依赖 eval） */
export function jsClickByText(sel) {
  return `(() => { const { el, matches } = ${INJECT}(${JSON.stringify(textOf(sel))}); el.click(); return { clicked: true, matches, tag: el.tagName.toLowerCase() }; })()`;
}

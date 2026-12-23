import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextSelector, textOf, locateByCss, locateExpression, locateByText, jsClickByText, pickByText } from '../../scripts/selectors.mjs';

const VISIBLE = { visibility: 'visible', display: 'block', opacity: '1' };

// 最小假 DOM：只实现 pickByText 用到的面（childNodes / 文本节点 / 尺寸 / 计算样式 / click / scrollIntoView）
function el(text, { w = 28, h = 22, tag = 'SPAN', cs = VISIBLE, children = null } = {}) {
  return {
    tagName: tag,
    childNodes: children ?? (text === null ? [] : [{ nodeType: 3, textContent: text }]),
    style: cs,
    getBoundingClientRect: () => ({ x: 10, y: 20, width: w, height: h }),
    scrollIntoView() { this.scrolled = true; },
    click() { this.clicked = true; },
  };
}

function withFakeDom(elements, fn) {
  const hadDoc = Object.hasOwn(globalThis, 'document');
  const hadCs = Object.hasOwn(globalThis, 'getComputedStyle');
  const prevDoc = globalThis.document;
  const prevCs = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: (sel) => { assert.equal(sel, 'body *'); return elements; } };
  globalThis.getComputedStyle = (node) => node.style;
  try {
    return fn();
  } finally {
    if (hadDoc) globalThis.document = prevDoc; else delete globalThis.document;
    if (hadCs) globalThis.getComputedStyle = prevCs; else delete globalThis.getComputedStyle;
  }
}

test('text= 选择器的识别与取值', () => {
  assert.equal(isTextSelector('text=清空'), true);
  assert.equal(isTextSelector('text='), false, '空文本不算');
  assert.equal(isTextSelector('text'), false);
  assert.equal(isTextSelector('#a'), false);
  assert.equal(textOf('text=清空'), '清空');
});

test('pickByText：按元素自身文本节点精确匹配（trim），跳过不可见的，取 DOM 顺序第一个', () => {
  const hidden = el('清空', { w: 0 });
  const wrapper = el('已筛选：', { children: [{ nodeType: 3, textContent: '已筛选：' }, { nodeType: 1, childNodes: [{ nodeType: 3, textContent: '清空' }] }] });
  const first = el(' 清空 ');
  const second = el('清空', { tag: 'DIV' });
  const other = el('取消');
  withFakeDom([hidden, wrapper, other, first, second], () => {
    const hit = pickByText('清空');
    assert.equal(hit.el, first, '包裹元素不匹配：它自身的文本是「已筛选：」');
    assert.equal(hit.matches, 2);
  });
});

test('pickByText：display:none / visibility:hidden / opacity:0 都算不可见', () => {
  const none = el('清空', { cs: { visibility: 'visible', display: 'none', opacity: '1' } });
  const hid = el('清空', { cs: { visibility: 'hidden', display: 'block', opacity: '1' } });
  const fade = el('清空', { cs: { visibility: 'visible', display: 'block', opacity: '0' } });
  withFakeDom([none, hid, fade], () => {
    assert.throws(() => pickByText('清空'), /找不到文本为「清空」的可见元素（另有 3 个不可见的同名元素）/);
  });
});

test('pickByText：一个都没有时报错且不带「另有」', () => {
  withFakeDom([el('取消'), el('确定')], () => {
    assert.throws(() => pickByText('清空'), (e) => e.message === '找不到文本为「清空」的可见元素');
  });
});

test('生成的页面内表达式：注入的是 pickByText 的源码，参数经 JSON 转义', () => {
  const locate = locateByText('text=清空');
  assert.match(locate, /^\(\(\) => \{ const \{ el, matches \} = \(function pickByText\(want\) \{/);
  assert.match(locate, /\)\("清空"\); el\.scrollIntoView\(\{ block: 'center', inline: 'center' \}\);/);
  assert.match(locate, /matches, tag: el\.tagName\.toLowerCase\(\) \}/);
  assert.match(jsClickByText('text=清空'), /el\.click\(\); return \{ clicked: true, matches, tag: el\.tagName\.toLowerCase\(\) \}/);
  assert.ok(jsClickByText('text="引号"').includes('("\\"引号\\"")'), '引号必须被转义，否则表达式被截断');
});

test('CSS 路径：选择器含引号也不会把表达式截断', () => {
  const expr = locateByCss("#a'b");
  assert.ok(expr.includes('document.querySelector("#a\'b")'));
  assert.ok(expr.includes('选择器未命中: #a\'b'));
  assert.doesNotThrow(() => new Function(`return ${expr}`));
  assert.doesNotThrow(() => new Function(`return ${locateByText('text=清空')}`));
});

test('locateExpression 是统一入口：text= 走文本，其余走 CSS', () => {
  assert.equal(locateExpression('text=清空'), locateByText('text=清空'));
  assert.equal(locateExpression('.ant-btn'), locateByCss('.ant-btn'));
});

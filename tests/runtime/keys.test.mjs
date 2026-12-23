import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeKey, parseModifiers } from '../../scripts/keys.mjs';

const down = (key, mods = 0) => describeKey(key, mods).down;
const up = (key, mods = 0) => describeKey(key, mods).up;

test('编辑键：rawKeyDown，带 code 与虚拟键码，不带 text（只发 key 时 Backspace 无效却报成功）', () => {
  assert.deepEqual(down('Backspace'), {
    type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', modifiers: 0, windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
  });
  assert.equal(up('Backspace').type, 'keyUp');
  assert.equal(down('backspace').code, 'Backspace');
  assert.equal(down('Escape').windowsVirtualKeyCode, 27);
  assert.equal(down('esc').key, 'Escape');
  assert.equal(down('Tab').code, 'Tab');
  assert.equal(down('ArrowLeft').windowsVirtualKeyCode, 37);
  assert.equal(down('ArrowDown').windowsVirtualKeyCode, 40);
  assert.equal(down('Delete').windowsVirtualKeyCode, 46);
  assert.equal(down('PageUp').windowsVirtualKeyCode, 33);
  assert.equal(down('F5').code, 'F5');
  assert.equal(down('f12').windowsVirtualKeyCode, 123);
});

test('产生文本的按键：keyDown + text（Chromium 据此插入字符）', () => {
  assert.equal(down('Enter').text, '\r');
  assert.equal(down('return').type, 'keyDown');
  assert.equal(down('a').text, 'a');
  assert.equal(down('a').code, 'KeyA');
  assert.equal(down('a').windowsVirtualKeyCode, 65);
  assert.equal(down('5').code, 'Digit5');
  assert.equal(down(' ').code, 'Space');
  assert.equal(down(' ').text, ' ');
  assert.equal(down('space').windowsVirtualKeyCode, 32);
});

test('Shift 改变可打印键的 key 与 text；修饰位原样带在事件上', () => {
  const a = down('a', 8);
  assert.equal(a.key, 'A');
  assert.equal(a.text, 'A');
  assert.equal(a.modifiers, 8);
  const sym = down('-', 8);
  assert.equal(sym.key, '_');
  assert.equal(sym.text, '_');
  assert.equal(sym.code, 'Minus');
  assert.equal(sym.windowsVirtualKeyCode, 189);
  assert.equal(down('ArrowLeft', 8).type, 'rawKeyDown');
  assert.equal(up('a', 8).modifiers, 8);
});

test('Ctrl / Alt / Meta 组合键不带文本（否则会多敲进一个字符）', () => {
  const a = down('a', 2);
  assert.equal(a.type, 'rawKeyDown');
  assert.equal(a.text, undefined);
  assert.equal(a.windowsVirtualKeyCode, 65);
  assert.equal(down('Enter', 4).text, undefined);
  assert.equal(down('c', 1 | 2).type, 'rawKeyDown');
});

test('非 ASCII 单字符没有 US 键码，靠 key + text 投递', () => {
  assert.deepEqual(down('中'), {
    type: 'keyDown', key: '中', code: '', modifiers: 0, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0, text: '中', unmodifiedText: '中',
  });
});

test('未知按键直接抛错，不静默发一个无效事件', () => {
  assert.throws(() => describeKey('Foo'), /未知按键「Foo」/);
  assert.throws(() => describeKey('F13'), /未知按键「F13」/);
  assert.throws(() => describeKey('\u007f'), /未知按键/);
  assert.throws(() => describeKey(''), /按键名不能为空/);
  assert.throws(() => describeKey(null), /按键名不能为空/);
});

test('parseModifiers：不分大小写、别名归一、未知修饰键抛错', () => {
  assert.deepEqual(parseModifiers('Ctrl,Shift'), { mask: 10, labels: ['ctrl', 'shift'] });
  assert.deepEqual(parseModifiers(' CMD '), { mask: 4, labels: ['cmd'] });
  assert.deepEqual(parseModifiers('control'), { mask: 2, labels: ['control'] });
  assert.deepEqual(parseModifiers(''), { mask: 0, labels: [] });
  assert.deepEqual(parseModifiers(undefined), { mask: 0, labels: [] });
  assert.throws(() => parseModifiers('ctrl,bogus'), /未知修饰键「bogus」/);
});

// keys.mjs — 按键名 → CDP Input.dispatchKeyEvent 字段（key / code / 虚拟键码 / text）的唯一出处
// 只发 key + modifiers 时 Chromium 不把它当成真实的编辑键（Backspace、Enter 无效却返回成功）：
// 2026-12-23 在小豆芽 4.2.47 的搜索框实测（Input.insertText 写值后 key Backspace 值不变），
// 补齐 code 与 windowsVirtualKeyCode 后生效。键码按 US 布局（与 Puppeteer 的按键表一致）。

// CDP modifiers 位掩码：Alt=1 Ctrl=2 Meta=4 Shift=8
export const MODIFIERS = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 };

const MODIFIER_ALIASES = ['control', 'cmd', 'command'];

/** 解析 --modifiers 的值（逗号分隔）→ { mask, labels }；未知修饰键直接抛错，不静默忽略 */
export function parseModifiers(text) {
  const labels = String(text ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  let mask = 0;
  for (const label of labels) {
    const bit = MODIFIERS[label];
    if (!bit) {
      const known = Object.keys(MODIFIERS).filter((k) => !MODIFIER_ALIASES.includes(k)).join(' / ');
      throw new Error(`未知修饰键「${label}」（可用：${known}）`);
    }
    mask |= bit;
  }
  return { mask, labels };
}

// 具名按键: 名字（小写）→ [key, code, windowsVirtualKeyCode, 可选：按一下产生的文本]
const NAMED = {
  backspace: ['Backspace', 'Backspace', 8],
  tab: ['Tab', 'Tab', 9],
  enter: ['Enter', 'Enter', 13, '\r'],
  return: ['Enter', 'Enter', 13, '\r'],
  escape: ['Escape', 'Escape', 27],
  esc: ['Escape', 'Escape', 27],
  space: [' ', 'Space', 32, ' '],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  arrowup: ['ArrowUp', 'ArrowUp', 38],
  arrowright: ['ArrowRight', 'ArrowRight', 39],
  arrowdown: ['ArrowDown', 'ArrowDown', 40],
  delete: ['Delete', 'Delete', 46],
  del: ['Delete', 'Delete', 46],
  insert: ['Insert', 'Insert', 45],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
};

const NAMED_HELP = Object.keys(NAMED).filter((k) => !['return', 'esc', 'del'].includes(k)).join(' / ');

// US 布局的 ASCII 符号: 字符 → [code, windowsVirtualKeyCode, Shift 后的字符]
const SYMBOLS = {
  '-': ['Minus', 189, '_'],
  '=': ['Equal', 187, '+'],
  '[': ['BracketLeft', 219, '{'],
  ']': ['BracketRight', 221, '}'],
  '\\': ['Backslash', 220, '|'],
  ';': ['Semicolon', 186, ':'],
  "'": ['Quote', 222, '"'],
  ',': ['Comma', 188, '<'],
  '.': ['Period', 190, '>'],
  '/': ['Slash', 191, '?'],
  '`': ['Backquote', 192, '~'],
};

/**
 * 一次按键的事件描述 → { down, up }，字段直接喂 Input.dispatchKeyEvent。
 * key：具名按键（Backspace / Enter / Escape / Tab / ArrowLeft… / F1-F12，不分大小写）或单个字符（a / 5 / - / 中）。
 * 有文本的按键 down 是 keyDown（会插入文本），组合键与编辑键是 rawKeyDown。
 */
export function describeKey(key, modifiers = 0) {
  if (typeof key !== 'string' || key.length === 0) throw new Error('按键名不能为空（如 Backspace / Enter / a / F5）');
  let keyName = key;
  let code = '';
  let vk = 0;
  let text = '';
  const shift = (modifiers & MODIFIERS.shift) !== 0;
  if (key.length === 1) {
    const ch = key;
    if (ch === ' ') {
      keyName = ' '; code = 'Space'; vk = 32; text = ' ';
    } else if (/[a-z]/i.test(ch)) {
      code = `Key${ch.toUpperCase()}`;
      vk = ch.toUpperCase().charCodeAt(0);
      keyName = shift ? ch.toUpperCase() : ch.toLowerCase();
      text = keyName;
    } else if (/[0-9]/.test(ch)) {
      code = `Digit${ch}`; vk = ch.charCodeAt(0); text = ch;
    } else if (ch.charCodeAt(0) < 128) {
      const sym = SYMBOLS[ch];
      if (!sym) throw new Error(`未知按键「${ch}」`);
      [code, vk] = sym;
      keyName = shift ? sym[2] : ch;
      text = keyName;
    } else {
      text = ch; // 非 ASCII 单字符（如「中」）没有 US 键码，靠 key + text 投递
    }
  } else {
    const name = key.toLowerCase();
    const fn = /^f([1-9]|1[0-2])$/.exec(name);
    if (fn) {
      keyName = `F${fn[1]}`; code = keyName; vk = 111 + Number(fn[1]);
    } else if (NAMED[name]) {
      [keyName, code, vk, text = ''] = NAMED[name];
    } else {
      throw new Error(`未知按键「${key}」（可用：${NAMED_HELP} / F1-F12 / 单字符）`);
    }
  }
  if (modifiers & (MODIFIERS.alt | MODIFIERS.ctrl | MODIFIERS.meta)) text = '';
  const base = { key: keyName, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  const down = text ? { type: 'keyDown', ...base, text, unmodifiedText: text } : { type: 'rawKeyDown', ...base };
  return { down, up: { type: 'keyUp', ...base } };
}

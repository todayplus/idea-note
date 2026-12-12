// 분류: 기본 분류(config.js) + 사용자가 추가한 분류
// 추가한 분류는 'settings'(기기 저장소)에 두고, 드라이브의 '_아이디어노트설정.json'으로 다른 기기와 맞춘다.

import { CATEGORIES } from './config.js';
import { kv, bus } from './env.js';

export const MAX_CATEGORY_LEN = 20;
const CUSTOM_COLORS = 4; // 추가 분류 4개까지 고유 색(--cat-5 ~ --cat-8), 그 뒤는 회색

export const cleanCategory = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY_LEN);

export async function loadSettings() {
  const s = (await kv.get('settings')) || {};
  return { ...s, categories: Array.isArray(s.categories) ? s.categories.filter((c) => typeof c === 'string') : [], rev: s.rev || 0 };
}

async function saveSettings(patch) {
  const s = await loadSettings();
  const next = { ...s, ...patch, dirty: true, rev: (s.rev || 0) + 1 };
  await kv.set('settings', next);
  bus.post({ type: 'changed' });
  return next;
}

export async function customCategories() {
  return (await loadSettings()).categories.filter((c) => !CATEGORIES.includes(c));
}

/** 기본 + 추가 분류(+ 아이디어에 이미 쓰인 분류)를 중복 없이 */
export function mergeCategories(custom, used = []) {
  return [...new Set([...CATEGORIES, ...custom, ...used.filter(Boolean)])];
}

/** 새 분류 추가. 성공하면 이름을, 이미 있으면 그 이름을, 비었으면 '' */
export async function addCategory(name) {
  const c = cleanCategory(name);
  if (!c) return '';
  const s = await loadSettings();
  if (CATEGORIES.includes(c) || s.categories.includes(c)) return c;
  await saveSettings({ categories: [...s.categories, c] });
  return c;
}

export async function removeCategory(name) {
  const s = await loadSettings();
  if (!s.categories.includes(name)) return false;
  await saveSettings({ categories: s.categories.filter((c) => c !== name) });
  return true;
}

// 추가 분류 색: [data-cat="이름"] 규칙을 문서에 넣는다(분류 표시는 모두 data-cat을 쓴다)
const cssStr = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
export function applyCategoryColors(custom, doc = globalThis.document) {
  if (!doc) return;
  let st = doc.getElementById('catColors');
  if (!st) {
    st = doc.createElement('style');
    st.id = 'catColors';
    doc.head.appendChild(st);
  }
  st.textContent = custom.slice(0, CUSTOM_COLORS)
    .map((c, i) => `[data-cat=${cssStr(c)}]{--c:var(--cat-${5 + i})}`).join('\n');
}

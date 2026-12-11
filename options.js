// options.js - 設定とヘルプページ制御 (ES Module)

import { DEFAULT_SETTINGS } from './js/constants.js';

const searchEngineSelect = document.getElementById('searchEngineSelect');
const suggestToggle = document.getElementById('suggestToggle');
const shortcutsGuideToggle = document.getElementById('shortcutsGuideToggle');
const slotNumbersToggle = document.getElementById('slotNumbersToggle');
const newTabSlotToggle = document.getElementById('newTabSlotToggle');
const smartGroupReturnToggle = document.getElementById('smartGroupReturnToggle');
const ungroupLinkTabsToggle = document.getElementById('ungroupLinkTabsToggle');
const tabSetsToggle = document.getElementById('tabSetsToggle');
const saveStatus = document.getElementById('saveStatus');
const chipsContainer = document.getElementById('chipsContainer');
const customUrlInput = document.getElementById('customUrlInput');
const tagsInputBox = document.getElementById('tagsInputBox');
const tabSetsChipsContainer = document.getElementById('tabSetsChipsContainer');
const tabSetInput = document.getElementById('tabSetInput');
const tabSetsInputBox = document.getElementById('tabSetsInputBox');

let saveTimeout = null;
let customUrls = [];
let tabSetNames = ['Default'];

function showSaved() {
  saveStatus.classList.add('show');
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveStatus.classList.remove('show');
  }, 1600);
}

function renderChipList(container, items, onRemove) {
  if (!container) return;
  container.replaceChildren();
  items.forEach((label, idx) => {
    const chip = document.createElement('div');
    chip.className = 'url-chip';

    const text = document.createElement('span');
    text.className = 'chip-text';
    text.textContent = label;
    chip.appendChild(text);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'chip-remove';
    removeBtn.textContent = '×';
    removeBtn.setAttribute('aria-label', `${label} を削除`);
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onRemove(label, idx);
    });
    chip.appendChild(removeBtn);
    container.appendChild(chip);
  });
}

function renderAllChips() {
  renderChipList(chipsContainer, customUrls, (_, idx) => {
    customUrls.splice(idx, 1);
    renderAllChips();
    saveSettings();
  });

  renderChipList(tabSetsChipsContainer, tabSetNames, async (name, idx) => {
    const { currentTabSetName = 'Default', savedTabSets = {} } = await chrome.storage.local
      .get({ currentTabSetName: 'Default', savedTabSets: {} })
      .catch(() => ({ currentTabSetName: 'Default', savedTabSets: {} }));

    if (name === currentTabSetName) {
      alert(`現在使用中のタブセット「${name}」は削除できません。先に別のタブセットへ切り替えてください。`);
      return;
    }

    tabSetNames.splice(idx, 1);
    if (tabSetNames.length === 0) {
      tabSetNames = ['Default'];
    }
    if (savedTabSets[name]) {
      delete savedTabSets[name];
      await chrome.storage.local.set({ savedTabSets }).catch(() => {});
    }
    renderAllChips();
    saveSettings();
  });
}

function bindTagBox(boxEl, inputEl, onAdd) {
  if (!boxEl || !inputEl) return;
  boxEl.addEventListener('click', (e) => {
    if (e.target !== inputEl && !e.target.classList.contains('chip-remove')) {
      inputEl.focus();
    }
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      const val = inputEl.value.trim();
      if (!val) return;
      onAdd(val);
      inputEl.value = '';
    }
  });
}

bindTagBox(tagsInputBox, customUrlInput, (val) => {
  if (!customUrls.includes(val)) {
    customUrls.push(val);
    renderAllChips();
    saveSettings();
  }
});

bindTagBox(tabSetsInputBox, tabSetInput, (rawVal) => {
  const val = rawVal.replace(/^\/+/, '').trim();
  if (val && !tabSetNames.includes(val)) {
    tabSetNames.push(val);
    renderAllChips();
    saveSettings();
  }
});

async function loadSettings() {
  try {
    const data = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    searchEngineSelect.value = data.searchEngine;
    suggestToggle.checked = data.enableSuggest;
    shortcutsGuideToggle.checked = data.showShortcutsGuide !== false;
    slotNumbersToggle.checked = data.showSlotNumbers !== false;
    newTabSlotToggle.checked = data.showNewTabSlot === true;
    smartGroupReturnToggle.checked = data.smartGroupReturn !== false;
    ungroupLinkTabsToggle.checked = data.ungroupLinkTabs !== false;
    tabSetsToggle.checked = data.enableTabSets === true;
    customUrls = Array.isArray(data.customUrls) ? data.customUrls : [];
    tabSetNames = (Array.isArray(data.tabSetNames) && data.tabSetNames.length > 0)
      ? data.tabSetNames
      : ['Default'];
    renderAllChips();
  } catch (err) {
    console.warn('設定読み込み失敗:', err);
  }
}

async function saveSettings() {
  try {
    await chrome.storage.sync.set({
      searchEngine: searchEngineSelect.value,
      enableSuggest: suggestToggle.checked,
      showShortcutsGuide: shortcutsGuideToggle.checked,
      showSlotNumbers: slotNumbersToggle.checked,
      showNewTabSlot: newTabSlotToggle.checked,
      smartGroupReturn: smartGroupReturnToggle.checked,
      ungroupLinkTabs: ungroupLinkTabsToggle.checked,
      enableTabSets: tabSetsToggle.checked,
      tabSetNames,
      customUrls
    });
    showSaved();
  } catch (err) {
    console.warn('設定保存失敗:', err);
  }
}

[
  searchEngineSelect,
  suggestToggle,
  shortcutsGuideToggle,
  slotNumbersToggle,
  newTabSlotToggle,
  smartGroupReturnToggle,
  ungroupLinkTabsToggle,
  tabSetsToggle
].forEach((el) => {
  el?.addEventListener('change', saveSettings);
});

document.querySelectorAll('.shortcut-open-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });
});

function applyPlatformKeys() {
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
  document.querySelectorAll('[data-mac]').forEach((el) => {
    el.textContent = isMac ? el.dataset.mac : el.dataset.win;
  });
}

applyPlatformKeys();
loadSettings();

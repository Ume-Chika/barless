// js/background-tabsets.js - タブセット（タブ＆グループ一式）の保存・休止復元・切替

import { bgState, activateAndWakeTab } from './background-tabs.js';
import { isNewTabUrl } from './constants.js';
import {
  getCheckedOutTabs, saveCheckedOutTabs, getRestoredTabMeta, saveRestoredTabMeta, updateRemappedGroupIds
} from './split-state.js';
import { placeTabInGroup, reconcileCheckedOutTabs } from './split-reconcile.js';
import { captureWindowSnapshot } from './tabset-snapshot.js';

export const pendingDiscardTabIds = new Set();
const tabGroupSpecMap = new Map();

// 裏タブを休止（discard）化し、ID変化時のメタデータ引き継ぎとグループ所属維持を保証する
export async function discardBackgroundTab(tabId) {
  pendingDiscardTabIds.delete(tabId);
  const groupSpec = tabGroupSpecMap.get(tabId);
  tabGroupSpecMap.delete(tabId);
  if (!chrome.tabs.discard) return;

  try {
    const beforeTab = await chrome.tabs.get(tabId).catch(() => null);
    if (!beforeTab || beforeTab.active) return;
    const origGroupId = beforeTab.groupId;

    const discarded = await chrome.tabs.discard(tabId);
    if (!discarded) return;

    if (origGroupId && origGroupId !== -1 && discarded.groupId !== origGroupId && chrome.tabs.group) {
      try {
        await chrome.tabs.group({ tabIds: discarded.id, groupId: origGroupId });
      } catch (_) {
        if (groupSpec && chrome.tabGroups) {
          const newGid = await chrome.tabs.group({ tabIds: discarded.id, createProperties: { windowId: beforeTab.windowId } }).catch(() => null);
          if (newGid) await chrome.tabGroups.update(newGid, groupSpec).catch(() => {});
        }
      }
    }
    if (discarded.id && discarded.id !== tabId) {
      const metaMap = await getRestoredTabMeta();
      if (metaMap[tabId]) {
        metaMap[discarded.id] = metaMap[tabId];
        delete metaMap[tabId];
        await saveRestoredTabMeta(metaMap);
      }
    }
  } catch (_) {}
}

// 切替前に休止待ちを破棄し、分割解除および貸出中タブの全返却でグループ構造を正常化する
export async function prepareWindowForTabSetChange(winId) {
  pendingDiscardTabIds.clear();
  tabGroupSpecMap.clear();
  const preTabs = await chrome.tabs.query({ windowId: winId }).catch(() => []);
  if (chrome.tabs.unsplit) {
    const splitIds = new Set(preTabs.map(t => t.splitViewId).filter(id => id && id !== -1));
    for (const sid of splitIds) await chrome.tabs.unsplit(sid).catch(() => {});
  }
  await reconcileCheckedOutTabs(winId);

  const map = await getCheckedOutTabs();
  const entries = Object.entries(map).filter(([, c]) => !c.windowId || c.windowId === winId);
  if (entries.length === 0) return;

  entries.sort((a, b) => (a[1].logicalIndex ?? 0) - (b[1].logicalIndex ?? 0));
  for (const [tidStr, checkout] of entries) {
    const tid = parseInt(tidStr, 10);
    delete map[tid];
    if (preTabs.some(t => t.id === tid)) {
      const effectiveGid = await placeTabInGroup(tid, checkout, winId, map);
      updateRemappedGroupIds(map, checkout.groupId, effectiveGid);
    }
  }
  await saveCheckedOutTabs(map);
}

// 現在のウィンドウのタブ＆タブグループ構成を保存し、指定セットを展開（裏タブは休止化）する
export async function switchTabSet(targetSetName, windowId) {
  if (!targetSetName) return;
  const winId = windowId || (await chrome.windows.getCurrent().catch(() => null))?.id;
  if (!winId) return;
  await prepareWindowForTabSetChange(winId);

  const localData = await chrome.storage.local.get({ currentTabSetName: 'Default', savedTabSets: {} })
    .catch(() => ({ currentTabSetName: 'Default', savedTabSets: {} }));
  const currentSetName = localData.currentTabSetName || 'Default';
  if (currentSetName === targetSetName) return;
  const savedTabSets = localData.savedTabSets || {};

  // Barless上で削除操作された遅延クローズ対象タブは保存スナップショットから除外する
  const { currentTabs, snapshot } = await captureWindowSnapshot(
    winId, savedTabSets[currentSetName]?.tabs, bgState.queuedCloseTabIds || new Set());
  if (currentTabs.length === 0) return;
  bgState.queuedCloseTabIds.clear();
  bgState.fallbackActiveTabId = null;

  savedTabSets[currentSetName] = { updatedAt: Date.now(), ...snapshot };
  const oldTabIds = currentTabs.map(t => t.id);
  const targetSet = savedTabSets[targetSetName];
  const persist = () => chrome.storage.local.set({ currentTabSetName: targetSetName, savedTabSets });

  if (!targetSet || !Array.isArray(targetSet.tabs) || targetSet.tabs.length === 0) {
    const freshTab = await chrome.tabs.create({ windowId: winId, active: true }).catch(() => null);
    if (!freshTab) return;
    await persist();
    if (oldTabIds.length > 0) await chrome.tabs.remove(oldTabIds).catch(() => {});
    await activateAndWakeTab(freshTab.id, winId);
    return;
  }
  await expandTabSet(targetSet, winId, oldTabIds, persist);
}

// タブセットを展開し、生成確定後に beforeRemove を待ってから旧タブを削除する
export async function expandTabSet(targetSet, winId, oldTabIds, beforeRemove = async () => {}) {
  const restoredMeta = await getRestoredTabMeta();
  const activeIdx = Math.max(0, targetSet.tabs.findIndex(t => t.active));
  const createdTabs = [];
  const bgDiscardCandidateIds = [];
  const groupMembers = new Map();
  const now = Date.now();

  for (let i = 0; i < targetSet.tabs.length; i++) {
    const item = targetSet.tabs[i];
    const isTargetActive = i === activeIdx;
    const createOpts = { windowId: winId, pinned: Boolean(item.pinned), active: isTargetActive };
    if (item.url && !isNewTabUrl(item.url)) createOpts.url = item.url;

    const created = await chrome.tabs.create(createOpts).catch(() => {
      delete createOpts.url;
      return chrome.tabs.create(createOpts).catch(() => null);
    });
    if (!created) continue;
    createdTabs.push(created);

    if (item.title || item.favIconUrl) {
      restoredMeta[created.id] = { title: item.title || '', favIconUrl: item.favIconUrl || '', url: item.url || '', timestamp: now };
    }
    if (!isTargetActive && createOpts.url) bgDiscardCandidateIds.push(created.id);
    if (item.groupKey) {
      if (!groupMembers.has(item.groupKey)) groupMembers.set(item.groupKey, []);
      groupMembers.get(item.groupKey).push(created.id);
    }
  }
  if (createdTabs.length === 0) return;

  // 新タブ群の生成確定後にのみ currentTabSetName を更新し旧タブを削除する（他セットの上書き破壊を防止）
  await Promise.all([beforeRemove(), saveRestoredTabMeta(restoredMeta)]);
  if (oldTabIds.length > 0) await chrome.tabs.remove(oldTabIds).catch(() => {});

  const activeCreatedId = createdTabs[activeIdx]?.id || createdTabs[0]?.id;
  if (chrome.tabs.group && chrome.tabGroups && Array.isArray(targetSet.groups)) {
    for (const gInfo of targetSet.groups) {
      const tabIds = groupMembers.get(gInfo.key);
      if (!tabIds || tabIds.length === 0) continue;
      const spec = { title: gInfo.title || '', color: gInfo.color || 'grey', collapsed: Boolean(gInfo.collapsed && !tabIds.includes(activeCreatedId)) };
      for (const tid of tabIds) tabGroupSpecMap.set(tid, spec);
      try {
        const newGid = await chrome.tabs.group({ tabIds, createProperties: { windowId: winId } });
        await chrome.tabGroups.update(newGid, spec);
      } catch (_) {}
    }
  }

  if (activeCreatedId) await activateAndWakeTab(activeCreatedId, winId);

  for (const tid of bgDiscardCandidateIds) {
    const t = await chrome.tabs.get(tid).catch(() => null);
    if (!t || t.active) continue;
    if (t.url && t.url !== 'about:blank') await discardBackgroundTab(tid);
    else pendingDiscardTabIds.add(tid);
  }
}

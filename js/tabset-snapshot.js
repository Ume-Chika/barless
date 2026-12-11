// js/tabset-snapshot.js - ウィンドウ構成のタブセット形式スナップショット（切替・バックアップ共用）

import { getRestoredTabMeta } from './split-state.js';

// ウィンドウのタブ＆タブグループ構成をタブセット形式（groups/tabs）に変換する
export async function captureWindowSnapshot(winId, prevTabs = [], excludeIds = new Set()) {
  const [currentTabs, allGroups, restoredMeta] = await Promise.all([
    chrome.tabs.query({ windowId: winId }).catch(() => []),
    chrome.tabGroups ? chrome.tabGroups.query({}).catch(() => []) : Promise.resolve([]),
    getRestoredTabMeta()
  ]);
  const liveTabs = currentTabs.filter(t => !excludeIds.has(t.id));
  const groupById = new Map((allGroups || []).map(g => [g.id, g]));
  const groupKeyMap = new Map();
  const groupsSnapshot = [];
  for (const t of liveTabs) {
    const gid = t.groupId;
    if (gid && gid !== -1 && !groupKeyMap.has(gid)) {
      const g = groupById.get(gid);
      const key = `g_${groupsSnapshot.length}_${gid}`;
      groupKeyMap.set(gid, key);
      groupsSnapshot.push({
        key, title: g?.title || '', color: g?.color || 'grey', collapsed: Boolean(g?.collapsed)
      });
    }
  }

  const hasActiveLive = liveTabs.some(t => t.active);
  const tabsSnapshot = liveTabs.map((t, idx) => {
    const url = t.url || t.pendingUrl || restoredMeta[t.id]?.url || 'chrome://newtab/';
    const meta = restoredMeta[t.id] || prevTabs.find(p => p.url === url);
    const isFallbackTitle = !t.title || t.title === '新しいタブ' || t.title === 'New Tab' || (url && url.includes(t.title));
    return {
      url, title: (isFallbackTitle && meta?.title) ? meta.title : (t.title || ''),
      favIconUrl: t.favIconUrl || meta?.favIconUrl || '', pinned: Boolean(t.pinned),
      active: hasActiveLive ? Boolean(t.active) : (idx === 0),
      groupKey: (t.groupId && t.groupId !== -1 && groupKeyMap.has(t.groupId)) ? groupKeyMap.get(t.groupId) : null
    };
  });
  return { currentTabs, snapshot: { groups: groupsSnapshot, tabs: tabsSnapshot } };
}

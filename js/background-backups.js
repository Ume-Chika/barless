// js/background-backups.js - タブセットごとの定期バックアップ（各最大3件）と上書き復元

import { bgState } from './background-tabs.js';
import { prepareWindowForTabSetChange, expandTabSet } from './background-tabsets.js';
import { captureWindowSnapshot } from './tabset-snapshot.js';

const BACKUP_INTERVAL = 10;
const MAX_BACKUPS = 3;

// パレット起動ごとにカウントし、BACKUP_INTERVAL 回ごとに現在ウィンドウを先頭へ保存する
// ponytail: 連続起動時の read-modify-write 競合は無視（取りこぼしても次の周期で取れる）
export async function countOpenAndBackup(windowId) {
  if (!windowId) return;
  const local = await chrome.storage.local
    .get({ tabSetBackupCounter: 0, tabSetBackups: [], currentTabSetName: 'Default' })
    .catch(() => null);
  if (!local) return;

  const counter = local.tabSetBackupCounter + 1;
  if (counter < BACKUP_INTERVAL) {
    await chrome.storage.local.set({ tabSetBackupCounter: counter }).catch(() => {});
    return;
  }
  const { snapshot } = await captureWindowSnapshot(windowId);
  const setName = local.currentTabSetName || 'Default';
  const backup = { createdAt: Date.now(), setName, ...snapshot };
  // ponytail: 削除済みセットのバックアップは残る（最大 MAX_BACKUPS 件なので放置）
  const sameSet = local.tabSetBackups.filter(b => b.setName === setName);
  const others = local.tabSetBackups.filter(b => b.setName !== setName);
  const tabSetBackups = [backup, ...sameSet].slice(0, MAX_BACKUPS).concat(others);
  await chrome.storage.local.set({ tabSetBackupCounter: 0, tabSetBackups }).catch(() => {});
}

// 指定バックアップで現在ウィンドウ（今いるタブセット）を上書きする
export async function restoreBackup(createdAt, windowId) {
  const winId = windowId || (await chrome.windows.getCurrent().catch(() => null))?.id;
  const { tabSetBackups } = await chrome.storage.local.get({ tabSetBackups: [] }).catch(() => ({ tabSetBackups: [] }));
  const backup = tabSetBackups.find(b => b.createdAt === createdAt);
  if (!winId || !backup?.tabs?.length) return;

  await prepareWindowForTabSetChange(winId);
  const oldTabIds = (await chrome.tabs.query({ windowId: winId }).catch(() => [])).map(t => t.id);
  bgState.queuedCloseTabIds.clear();
  bgState.fallbackActiveTabId = null;
  await expandTabSet(backup, winId, oldTabIds);
}

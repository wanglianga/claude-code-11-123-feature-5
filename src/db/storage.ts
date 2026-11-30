// IndexedDB 封装：草稿、发布快照、玩家存档三类数据各自独立存放。
// 草稿可随意修改；快照一经发布不可变；存档通过 snapshotId + contentHash 绑定快照。

import type { MigrationContract, SaveSlot, StoryProject, StorySnapshot } from '../core/types';

const DB_NAME = 'branchwork-db';
const DB_VERSION = 2;
const STORE_DRAFTS = 'drafts';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_SAVES = 'saves';
const STORE_CONTRACTS = 'migrationContracts';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        const store = db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'snapshotId' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SAVES)) {
        const store = db.createObjectStore(STORE_SAVES, { keyPath: 'saveId' });
        store.createIndex('snapshotId', 'snapshotId', { unique: false });
        store.createIndex('contentHash', 'contentHash', { unique: false });
        store.createIndex('projectId', 'projectId', { unique: false });
        // 嵌套 keyPath：迁移档的幂等键；普通存档没有该字段，不会进索引
        store.createIndex('idempotencyKey', 'migratedFrom.idempotencyKey', { unique: false });
      } else if (req.transaction) {
        // 旧版 v1 库升级：补建新增索引
        const saveStore = req.transaction.objectStore(STORE_SAVES);
        if (!saveStore.indexNames.contains('projectId')) {
          saveStore.createIndex('projectId', 'projectId', { unique: false });
        }
        if (!saveStore.indexNames.contains('idempotencyKey')) {
          saveStore.createIndex('idempotencyKey', 'migratedFrom.idempotencyKey', { unique: false });
        }
      }
      if (!db.objectStoreNames.contains(STORE_CONTRACTS)) {
        const store = db.createObjectStore(STORE_CONTRACTS, { keyPath: 'contractId' });
        store.createIndex('projectId', 'projectId', { unique: false });
        store.createIndex('sourceSnapshotId', 'sourceSnapshotId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = fn(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

function cursorAll<T>(storeName: string, indexName: string, key: IDBValidKey): Promise<T[]> {
  return openDB().then(
    (db) =>
      new Promise<T[]>((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readonly');
        const idx = transaction.objectStore(storeName).index(indexName);
        const out: T[] = [];
        idx.openCursor(key).onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
          if (cursor) {
            out.push(cursor.value as T);
            cursor.continue();
          } else {
            resolve(out);
          }
        };
        transaction.onerror = () => reject(transaction.error);
      }),
  );
}

// ---------- 草稿 ----------

export function saveDraft(project: StoryProject): Promise<IDBValidKey> {
  return tx(STORE_DRAFTS, 'readwrite', (store) => store.put(project));
}

export function loadDraft(id: string): Promise<StoryProject | undefined> {
  return tx<StoryProject>(STORE_DRAFTS, 'readonly', (store) => store.get(id));
}

export function listDrafts(): Promise<StoryProject[]> {
  return tx<StoryProject[]>(STORE_DRAFTS, 'readonly', (store) => store.getAll());
}

export function deleteDraft(id: string): Promise<void> {
  return tx(STORE_DRAFTS, 'readwrite', (store) => store.delete(id)).then(() => undefined);
}

// ---------- 发布快照（不可变） ----------

export function putSnapshot(snapshot: StorySnapshot): Promise<IDBValidKey> {
  return tx(STORE_SNAPSHOTS, 'readwrite', (store) => store.put(snapshot));
}

export function getSnapshot(snapshotId: string): Promise<StorySnapshot | undefined> {
  return tx<StorySnapshot>(STORE_SNAPSHOTS, 'readonly', (store) => store.get(snapshotId));
}

export function listSnapshots(): Promise<StorySnapshot[]> {
  return tx<StorySnapshot[]>(STORE_SNAPSHOTS, 'readonly', (store) => store.getAll());
}

export function listSnapshotsOfProject(projectId: string): Promise<StorySnapshot[]> {
  return cursorAll<StorySnapshot>(STORE_SNAPSHOTS, 'projectId', projectId);
}

// ---------- 玩家存档（绑定快照） ----------

export function putSave(save: SaveSlot): Promise<IDBValidKey> {
  return tx(STORE_SAVES, 'readwrite', (store) => store.put(save));
}

export function listSavesOfSnapshot(snapshotId: string): Promise<SaveSlot[]> {
  return cursorAll<SaveSlot>(STORE_SAVES, 'snapshotId', snapshotId);
}

export function deleteSave(saveId: string): Promise<void> {
  return tx(STORE_SAVES, 'readwrite', (store) => store.delete(saveId)).then(() => undefined);
}

/** 同一作品下的全部存档（跨快照），供迁移中心挑选旧档 */
export function listSavesOfProject(projectId: string): Promise<SaveSlot[]> {
  return cursorAll<SaveSlot>(STORE_SAVES, 'projectId', projectId);
}

/** 按幂等键查找迁移档：同一（旧档 + 合同 + 方式）已创建过则返回它，保证重复请求不重复执行效果 */
export function findMigratedSaveByIdempotencyKey(idempotencyKey: string): Promise<SaveSlot | undefined> {
  return openDB().then(
    (db) =>
      new Promise<SaveSlot | undefined>((resolve, reject) => {
        const transaction = db.transaction(STORE_SAVES, 'readonly');
        const idx = transaction.objectStore(STORE_SAVES).index('idempotencyKey');
        const req = idx.get(idempotencyKey);
        req.onsuccess = () => resolve(req.result as SaveSlot | undefined);
        req.onerror = () => reject(req.error);
      }),
  );
}

// ---------- 迁移合同（作者声明，按两端内容哈希绑定） ----------

export function putContract(contract: MigrationContract): Promise<IDBValidKey> {
  return tx(STORE_CONTRACTS, 'readwrite', (store) => store.put(contract));
}

export function listContracts(): Promise<MigrationContract[]> {
  return tx<MigrationContract[]>(STORE_CONTRACTS, 'readonly', (store) => store.getAll());
}

export function listContractsOfProject(projectId: string): Promise<MigrationContract[]> {
  return cursorAll<MigrationContract>(STORE_CONTRACTS, 'projectId', projectId);
}

export function deleteContract(contractId: string): Promise<void> {
  return tx(STORE_CONTRACTS, 'readwrite', (store) => store.delete(contractId)).then(() => undefined);
}

/**
 * 幂等创建迁移档：先按幂等键查重，已存在则原样返回，不再次写入、不再次结算效果。
 * 取消迁移时根本不会调用本函数，原档保持不动。
 */
export async function createMigratedSaveIdempotent(save: SaveSlot): Promise<{ save: SaveSlot; created: boolean }> {
  const key = save.migratedFrom?.idempotencyKey;
  if (!key) throw new Error('该存档缺少迁移来源，不能走幂等迁移写入');
  const existing = await findMigratedSaveByIdempotencyKey(key);
  if (existing) return { save: existing, created: false };
  await putSave(save);
  return { save, created: true };
}

/** 仅供测试：关闭连接并清空整个本地数据库 */
export async function __resetDatabaseForTests(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

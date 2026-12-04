/** @typedef {{id: IDBValidKey, name: string, source: string, description?: string}} SavedRecipe */

const legacyStoreName = 'recipes';
const storeName = 'savedRecipes';

/** @returns {Promise<IDBDatabase>} */
export function openRecipeLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('imagechef.recipe-library', 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
      if (!database.objectStoreNames.contains(legacyStoreName)) return;

      const transaction = request.transaction;
      if (!transaction) throw new Error('Recipe upgrade transaction is unavailable.');
      const entries = transaction.objectStore(legacyStoreName).openCursor();
      entries.onsuccess = () => {
        const cursor = entries.result;
        if (cursor) {
          store.add(cursor.value);
          cursor.continue();
        } else {
          database.deleteObjectStore(legacyStoreName);
        }
      };
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * @param {IDBDatabase} database
 * @returns {Promise<SavedRecipe[]>}
 */
export function readSavedRecipes(database) {
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName).objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * @param {IDBDatabase} database
 * @param {Omit<SavedRecipe, 'id'>} entry
 * @param {IDBValidKey} [existingId]
 * @returns {Promise<IDBValidKey>}
 */
export function writeSavedRecipe(database, entry, existingId) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    const request = existingId === undefined ? store.add(entry) : store.put({ ...entry, id: existingId });
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** @param {IDBDatabase} database @param {IDBValidKey} id @returns {Promise<void>} */
export function deleteSavedRecipe(database, id) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore(storeName).delete(id);
  });
}

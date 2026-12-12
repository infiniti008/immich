const TTL = 30_000;
// the server files an upload a little after it arrived, so a list read in that time would be out of date at once
const HOLD_AFTER_UPLOAD = 20_000;
const MAX_ENTRIES = 30;

type Entry = { at: number; value: Promise<unknown> };

const entries = new Map<string, Entry>();
let heldUntil = 0;
let isInFolders = false;

export const clearFolderCache = () => entries.clear();

/** Files are being added: lists are not kept for a while, as the folders still change under them */
export const holdFolderCache = (now = Date.now()) => {
  entries.clear();
  heldUntil = now + HOLD_AFTER_UPLOAD;
};

/** Lists stay as long as the user moves within the folder pages; coming in from elsewhere starts afresh */
export const setInFolders = (value: boolean) => {
  isInFolders = value;
};
export const wasInFolders = () => isInFolders;

// A folder is listed in full and a large one is megabytes, so a list is kept for a moment instead of being asked for
// again at every step through the tree. Whatever changes files has to clear it.
export const fromFolderCache = <T>(key: string, load: () => Promise<T>, now = Date.now()): Promise<T> => {
  if (now < heldUntil) {
    return load();
  }

  const hit = entries.get(key);
  if (hit && now - hit.at < TTL) {
    // the most recently used is last, and the first is the one to go
    entries.delete(key);
    entries.set(key, hit);
    return hit.value as Promise<T>;
  }

  const value = load();
  entries.delete(key);
  entries.set(key, { at: now, value });
  // a failed load must not be served again
  value.catch(() => entries.get(key)?.value === value && entries.delete(key));
  if (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value!);
  }
  return value;
};

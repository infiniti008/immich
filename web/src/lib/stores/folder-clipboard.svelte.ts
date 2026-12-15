export type CutFolder = {
  /** the account the folder belongs to */
  userId: string;
  /** the folder relative to the library, as the server takes it */
  folder: string;
  /** the same folder as the folder view knows it */
  path: string;
};

const STORAGE_KEY = 'folder-cut';

// kept in the tab, so that loading the page again does not lose what was cut
const read = (): CutFolder | undefined => {
  try {
    const value = JSON.parse(globalThis.sessionStorage?.getItem(STORAGE_KEY) ?? 'null');
    return typeof value?.userId === 'string' && typeof value?.folder === 'string' && typeof value?.path === 'string'
      ? value
      : undefined;
  } catch {
    return undefined;
  }
};

const write = (cut: CutFolder | undefined) => {
  try {
    if (cut) {
      globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(cut));
    } else {
      globalThis.sessionStorage?.removeItem(STORAGE_KEY);
    }
  } catch {
    // storage may be unavailable: the cut then lasts until the page is loaded again
  }
};

class FolderClipboard {
  #cut = $state<CutFolder | undefined>(read());

  get cut() {
    return this.#cut;
  }

  /** The cut folder, if it was cut in this account */
  forUser(userId: string) {
    return this.#cut?.userId === userId ? this.#cut : undefined;
  }

  set(cut: CutFolder) {
    this.#cut = cut;
    write(cut);
  }

  clear() {
    this.#cut = undefined;
    write(undefined);
  }
}

export const folderClipboard = new FolderClipboard();

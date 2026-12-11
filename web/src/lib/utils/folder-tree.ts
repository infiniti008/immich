import { TreeNode } from '#lib/utils/tree-utils.ts';

const isWithin = (folder: string) => (path: string) => path === folder || path.startsWith(`${folder}/`);

// A library holding a single folder must not merge with it: new folders are made from the library itself
const keepLibraries = (node: TreeNode) => {
  if (/(?:^|\/)library\/[^/]+$/.test(node.path)) {
    node.hasAssets = true;
  }
  // not `children`: it caches the list, which collapsing would leave stale
  for (const child of node.values()) {
    keepLibraries(child);
  }
};

// One tree for the ordinary and the locked folders. Locked paths are only known after the PIN was entered, so without
// it the tree holds the ordinary folders alone.
export const buildFolderTree = (paths: string[], lockedPaths: string[]) => {
  const all = [...paths];
  if (lockedPaths.length > 0) {
    all.push(...lockedPaths.filter((path) => !paths.includes(path)));
    all.sort((a, b) => a.localeCompare(b));
  }
  const root = TreeNode.fromPaths(all);
  keepLibraries(root);
  root.collapse();

  const mark = (node: TreeNode) => {
    node.hasOrdinary = paths.some(isWithin(node.path));
    node.hasLocked = lockedPaths.some(isWithin(node.path));
    for (const child of node.children) {
      mark(child);
    }
  };
  for (const node of root.children) {
    mark(node);
  }

  return root;
};

// Only folders inside an account's library can be moved whole. Moving the account folder or anything above it would
// sweep the entire library in or out.
export const isInsideLibrary = (path: string) => /\/library\/[^/]+\/./.test(path);

// The folder relative to the account's library: '' for the library itself, undefined for anything outside it
export const getLibraryFolder = (path: string, library: string) => {
  const match = /(?:^|\/)library\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (match?.[1] === library) {
    return match[2] ?? '';
  }
};

const MAX_DEPTH = 16;
const MAX_PATH_BYTES = 1024;
const MAX_NAME_BYTES = 255;
const byteLength = (value: string) => new TextEncoder().encode(value).length;

// Mirrors the server: it only takes names that survive filename sanitizing unchanged
const isFolderName = (name: string) =>
  name !== '' &&
  name === name.trim() &&
  !name.endsWith('.') &&
  !/[\p{Cc}/?<>\\:*|"]/u.test(name) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name) &&
  byteLength(name) <= MAX_NAME_BYTES;

export const isFolderPath = (path: string) => {
  const names = path.split('/');
  return names.length <= MAX_DEPTH && byteLength(path) <= MAX_PATH_BYTES && names.every((name) => isFolderName(name));
};

// A subfolder typed in another letter case means the existing one, not a second folder next to it
export const matchSubfolder = (tree: TreeNode, subfolder: string) => {
  const existing: string[][] = [];
  const collect = (node: TreeNode) => {
    for (const child of node.children) {
      existing.push(child.path.slice(tree.path.length).split('/').filter(Boolean));
      collect(child);
    }
  };
  collect(tree);

  const result: string[] = [];
  for (const [index, name] of subfolder.normalize('NFC').split('/').entries()) {
    const key = (names: string[]) => names.join('/').normalize('NFC').toLowerCase();
    const wanted = key([...result, name]);
    const found = existing.find((names) => key(names.slice(0, index + 1)) === wanted);
    result.push(found?.[index] ?? name);
  }
  return result.join('/');
};

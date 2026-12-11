import { TreeNode } from '#lib/utils/tree-utils.ts';

const isWithin = (folder: string) => (path: string) => path === folder || path.startsWith(`${folder}/`);

// One tree for the ordinary and the locked folders. Locked paths are only known after the PIN was entered, so without
// it the tree holds the ordinary folders alone.
export const buildFolderTree = (paths: string[], lockedPaths: string[]) => {
  const all = [...paths];
  if (lockedPaths.length > 0) {
    all.push(...lockedPaths.filter((path) => !paths.includes(path)));
    all.sort((a, b) => a.localeCompare(b));
  }
  const root = TreeNode.fromPaths(all);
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

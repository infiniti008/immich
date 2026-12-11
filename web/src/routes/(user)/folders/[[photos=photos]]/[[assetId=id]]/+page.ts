import { QueryParameter } from '#lib/constants.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { buildFolderTree } from '#lib/utils/folder-tree.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { AssetVisibility, getAssetsByOriginalPath, getAuthStatus, getUniqueOriginalPaths } from '@immich/sdk';
import type { PageLoad } from './$types';

// Nothing is cached: files move between the ordinary and the locked folders, and locked names must not linger
export const load = (async ({ url }) => {
  await authenticate(url);
  const [{ isElevated }, paths, $t] = await Promise.all([getAuthStatus(), getUniqueOriginalPaths({}), getFormatter()]);
  const lockedPaths = isElevated ? await getUniqueOriginalPaths({ visibility: AssetVisibility.Locked }) : [];

  const root = buildFolderTree(paths, lockedPaths);
  const path = url.searchParams.get(QueryParameter.PATH);
  const tree = path ? root.traverse(path) : root;

  let pathAssets = null;
  if (tree.hasAssets) {
    const [ordinary, locked] = await Promise.all([
      getAssetsByOriginalPath({ path: tree.path }),
      isElevated ? getAssetsByOriginalPath({ path: tree.path, visibility: AssetVisibility.Locked }) : [],
    ]);
    pathAssets = [...ordinary, ...locked];
    if (locked.length > 0) {
      pathAssets.sort((a, b) => a.originalPath.localeCompare(b.originalPath));
    }
  }

  return {
    isElevated,
    root,
    tree,
    pathAssets,
    meta: {
      title: $t('folders'),
    },
  };
}) satisfies PageLoad;

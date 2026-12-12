import { QueryParameter } from '#lib/constants.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { clearFolderCache, fromFolderCache, wasInFolders } from '#lib/utils/folder-cache.ts';
import { buildFolderTree } from '#lib/utils/folder-tree.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { AssetVisibility, getAssetsByOriginalPath, getAuthStatus, getUniqueOriginalPaths } from '@immich/sdk';
import type { PageLoad } from './$types';

// Whatever moves files in or out of a folder from elsewhere leaves the lists of the folders out of date
let isListening = false;
const listenForChanges = () => {
  if (isListening) {
    return;
  }
  isListening = true;
  eventManager.on({
    AuthLogin: () => clearFolderCache(),
    AuthLogout: () => clearFolderCache(),
    SessionLocked: () => clearFolderCache(),
    AssetsDelete: () => clearFolderCache(),
    AssetsArchive: () => clearFolderCache(),
    AssetsUnarchive: () => clearFolderCache(),
    AssetsUndoArchive: () => clearFolderCache(),
    AssetUpdate: () => clearFolderCache(),
    AssetsTag: () => clearFolderCache(),
    AssetEditsApplied: () => clearFolderCache(),
  });
};

export const load = (async ({ url }) => {
  await authenticate(url);
  listenForChanges();
  const path = url.searchParams.get(QueryParameter.PATH);
  if (!wasInFolders()) {
    // coming in from elsewhere: files may have been added there
    clearFolderCache();
  }

  const user = authManager.user.id;
  const cached = <T>(kind: string, folder: string, load: () => Promise<T>) =>
    fromFolderCache(`${user}|${kind}|${folder}`, load);
  const [{ isElevated }, paths, $t] = await Promise.all([
    getAuthStatus(),
    cached('paths', '', () => getUniqueOriginalPaths({})),
    getFormatter(),
  ]);
  const lockedPaths = isElevated
    ? await cached('locked-paths', '', () => getUniqueOriginalPaths({ visibility: AssetVisibility.Locked }))
    : [];

  const root = buildFolderTree(paths, lockedPaths);
  const tree = path ? root.traverse(path) : root;

  let pathAssets = null;
  if (tree.hasAssets) {
    const [ordinary, locked] = await Promise.all([
      cached('assets', tree.path, () => getAssetsByOriginalPath({ path: tree.path })),
      isElevated
        ? cached('locked-assets', tree.path, () =>
            getAssetsByOriginalPath({ path: tree.path, visibility: AssetVisibility.Locked }),
          )
        : [],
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

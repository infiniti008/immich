import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import FolderUploadModal from '#lib/modals/FolderUploadModal.svelte';
import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
import { getLibraryFolder } from '#lib/utils/folder-tree.ts';
import { handleError } from '#lib/utils/handle-error.ts';
import type { TreeNode } from '#lib/utils/tree-utils.ts';
import { AssetVisibility, getAssetsByOriginalPath, getFolderAssetIds, updateAssets } from '@immich/sdk';
import { modalManager, toastManager, type ActionItem } from '@immich/ui';
import { mdiLockOpenVariantOutline, mdiLockOutline, mdiTrayArrowUp } from '@mdi/js';
import { chunk } from 'lodash-es';
import type { MessageFormatter } from 'svelte-i18n';
import { refreshAll } from '$app/navigation';

export type FolderUploadTarget = {
  /** the folder as the folder view knows it */
  path: string;
  /** the same folder relative to the library, as the server takes it */
  folder: string;
  isLockedAssets: boolean;
};

/** The folder relative to the library of the signed-in account, if the folder view shows one of its folders */
export const getUploadFolder = (path: string) =>
  getLibraryFolder(path, authManager.user.storageLabel || authManager.user.id);

export const getFolderDropTarget = (tree: TreeNode): FolderUploadTarget | undefined => {
  const folder = getUploadFolder(tree.path);
  // the library itself is where uploads without a folder end up anyway
  if (folder) {
    return { path: tree.path, folder, isLockedAssets: !!tree.hasLocked && !tree.hasOrdinary };
  }
};

// The server files an upload into its folder in the background, so the folder fills up a moment later
const showWhenFiled = async ({ path, isLockedAssets }: FolderUploadTarget, ids: string[]) => {
  const missing = new Set(ids);
  const visibility = isLockedAssets ? AssetVisibility.Locked : undefined;
  try {
    for (let attempt = 0; attempt < 15 && missing.size > 0; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const assets = await getAssetsByOriginalPath({ path, visibility });
      const before = missing.size;
      for (const { id } of assets) {
        missing.delete(id);
      }
      if (missing.size < before) {
        await refreshAll();
      }
    }
  } catch (error) {
    // the PIN session may have ended meanwhile
    console.error('Unable to wait for uploaded files', error);
  }
  await refreshAll();
};

export const uploadToFolder = async (files: File[], target: FolderUploadTarget) => {
  const { folder, isLockedAssets } = target;
  const ids = await fileUploadHandler({ files, folder, isLockedAssets });
  await showWhenFiled(target, ids);
};

export const getFolderUploadAction = (
  $t: MessageFormatter,
  { tree, folder, isElevated }: { tree: TreeNode; folder: string; isElevated: boolean },
): ActionItem => ({
  title: $t('upload_to_folder'),
  icon: mdiTrayArrowUp,
  onAction: () => modalManager.show(FolderUploadModal, { tree, folder, isElevated }),
});

type Options = {
  path: string;
  name: string;
  /** take the folder out of the locked folder instead of putting it there */
  unlock?: boolean;
  onDone: () => unknown;
};

/** Moves a folder with all its subfolders into or out of the locked folder. The files stay where they are on disk. */
export const getFolderVisibilityAction = (
  $t: MessageFormatter,
  { path, name, unlock, onDone }: Options,
): ActionItem => ({
  title: unlock ? $t('remove_folder_from_locked') : $t('make_folder_locked'),
  icon: unlock ? mdiLockOpenVariantOutline : mdiLockOutline,
  onAction: async () => {
    let moved = false;
    try {
      const ids = await getFolderAssetIds({
        path,
        visibility: unlock ? AssetVisibility.Locked : AssetVisibility.Timeline,
      });
      if (ids.length === 0) {
        toastManager.primary($t('folder_visibility_empty'));
        return;
      }

      const confirmed = await modalManager.showDialog({
        title: unlock ? $t('remove_folder_from_locked') : $t('make_folder_locked'),
        prompt: $t(unlock ? 'remove_folder_from_locked_confirmation' : 'make_folder_locked_confirmation', {
          values: { folder: name, count: ids.length },
        }),
        confirmText: $t('move'),
        confirmColor: unlock ? 'danger' : 'primary',
        icon: unlock ? mdiLockOpenVariantOutline : mdiLockOutline,
      });
      if (!confirmed) {
        return;
      }

      moved = true;
      for (const batch of chunk(ids, 500)) {
        await updateAssets({
          assetBulkUpdateDto: { ids: batch, visibility: unlock ? AssetVisibility.Timeline : AssetVisibility.Locked },
        });
      }
    } catch (error) {
      handleError(error, $t('folder_visibility_failed'));
    }

    // a failure halfway through still leaves the page out of date
    if (moved) {
      await onDone();
    }
  },
});

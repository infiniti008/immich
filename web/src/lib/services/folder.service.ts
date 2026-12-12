import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import FolderUploadModal from '#lib/modals/FolderUploadModal.svelte';
import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
import { clearFolderCache } from '#lib/utils/folder-cache.ts';
import { getLibraryFolder } from '#lib/utils/folder-tree.ts';
import { waitForFiling } from '#lib/utils/folder-upload.ts';
import { handleError } from '#lib/utils/handle-error.ts';
import { isFoldersRoute } from '#lib/utils/navigation.ts';
import type { TreeNode } from '#lib/utils/tree-utils.ts';
import { AssetVisibility, getAssetInfo, getFolderAssetIds, isHttpError, updateAssets } from '@immich/sdk';
import { modalManager, toastManager, type ActionItem } from '@immich/ui';
import { mdiLockOpenVariantOutline, mdiLockOutline, mdiTrayArrowUp } from '@mdi/js';
import { chunk } from 'lodash-es';
import type { MessageFormatter } from 'svelte-i18n';
import { refreshAll } from '$app/navigation';
import { page } from '$app/state';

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

let refreshing: Promise<void> | undefined;
let refreshAgain = false;

/**
Loads the folder page again, as files were added, moved or removed. Calls made at about the same time share one
load, as a folder can be megabytes.
*/
export const refreshFolders = () => {
  clearFolderCache();
  if (refreshing) {
    refreshAgain = true;
    return refreshing;
  }

  refreshing = (async () => {
    try {
      do {
        await new Promise((resolve) => setTimeout(resolve, 0));
        refreshAgain = false;
        // the user may have left the folders meanwhile, and what they are looking at now must not be reloaded
        if (isFoldersRoute(page.route.id)) {
          try {
            await refreshAll();
          } catch (error) {
            console.error('Unable to reload the folders', error);
          }
        }
      } while (refreshAgain);
    } finally {
      // in the same step as the last check, so that a call made after it starts a run of its own
      refreshing = undefined;
    }
  })();
  return refreshing;
};

// An upload sits in the upload folder of its owner until the server has filed it
const isFiled = async (id: string) => {
  try {
    const { originalPath } = await getAssetInfo({ id });
    return !originalPath.includes(`/upload/${authManager.user.id}/`);
  } catch (error) {
    // gone: nothing to wait for. Anything else may pass, so the file is asked about again
    return isHttpError(error) && error.status === 404;
  }
};

/** Shows uploads that went into a folder once the server has filed them there */
export const refreshWhenFiled = async (ids: string[]) => {
  await waitForFiling(ids, isFiled);
  await refreshFolders();
};

export const uploadToFolder = async (files: File[], { folder, isLockedAssets }: FolderUploadTarget) => {
  await refreshWhenFiled(await fileUploadHandler({ files, folder, isLockedAssets }));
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

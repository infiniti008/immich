import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { featureFlagsManager } from '#lib/managers/feature-flags-manager.svelte.ts';
import FolderMoveModal from '#lib/modals/FolderMoveModal.svelte';
import FolderUploadModal from '#lib/modals/FolderUploadModal.svelte';
import { folderClipboard } from '#lib/stores/folder-clipboard.svelte.ts';
import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
import { clearFolderCache } from '#lib/utils/folder-cache.ts';
import { getFolderName, getPasteTarget, type FolderMoveResult } from '#lib/utils/folder-move.ts';
import { getLibraryFolder } from '#lib/utils/folder-tree.ts';
import { waitForFiling } from '#lib/utils/folder-upload.ts';
import { handleError } from '#lib/utils/handle-error.ts';
import { isFoldersRoute } from '#lib/utils/navigation.ts';
import type { TreeNode } from '#lib/utils/tree-utils.ts';
import {
  AssetVisibility,
  deleteAssets,
  getAssetInfo,
  getFolderAssetIds,
  getFolderMovePreview,
  isHttpError,
  updateAssets,
} from '@immich/sdk';
import { modalManager, toastManager, type ActionItem } from '@immich/ui';
import {
  mdiContentCut,
  mdiContentPaste,
  mdiDeleteOutline,
  mdiLockOpenVariantOutline,
  mdiLockOutline,
  mdiTrayArrowUp,
} from '@mdi/js';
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

/** Marks a folder to be moved: it moves when pasted into another folder */
export const getFolderCutAction = (
  $t: MessageFormatter,
  { folder, path }: { folder: string; path: string },
): ActionItem => ({
  title: $t('folder_cut'),
  icon: mdiContentCut,
  onAction: () => folderClipboard.set({ userId: authManager.user.id, folder, path }),
});

type PasteOptions = {
  /** the destination relative to the library, '' for the library itself */
  into: string;
  /** what to call the destination for the person */
  destination: string;
  onDone: () => unknown;
};

const pasteFolder = async ($t: MessageFormatter, { into, destination, onDone }: PasteOptions) => {
  const cut = folderClipboard.forUser(authManager.user.id);
  const target = cut && getPasteTarget(cut.folder, into);
  if (!cut || !target) {
    return;
  }

  let moved = false;
  try {
    const preview = await getFolderMovePreview({ $from: cut.folder, to: target });
    const total = preview.folders.reduce((sum, { count }) => sum + count, 0);
    if (total === 0) {
      toastManager.primary($t('folder_visibility_empty'));
      return;
    }

    const confirmed = await modalManager.showDialog({
      title: $t('folder_paste'),
      prompt: $t('folder_paste_confirmation', {
        values: { folder: getFolderName(cut.folder), destination, count: total },
      }),
      confirmText: $t('move'),
      icon: mdiContentPaste,
    });
    if (!confirmed) {
      return;
    }

    moved = true;
    const result = (await modalManager.show(FolderMoveModal, {
      from: cut.folder,
      to: target,
      before: preview.before,
      total,
    })) as FolderMoveResult | undefined;
    if (result && !result.cancelled && result.failed === 0) {
      // files that have no folder label are not moved by the server and would stay behind
      const left = await getFolderAssetIds({ path: cut.path }).catch(() => []);
      if (left.length > 0) {
        toastManager.warning($t('folder_move_left_behind', { values: { moved: result.moved, left: left.length } }));
      } else {
        folderClipboard.clear();
        toastManager.primary($t('folder_move_done', { values: { count: result.moved } }));
      }
    } else if (result) {
      // the folder stays cut: pasting again goes on with what is left
      toastManager.warning(
        $t(result.cancelled ? 'folder_move_stopped' : 'folder_move_partial', {
          values: { moved: result.moved, failed: result.failed },
        }),
      );
    }
  } catch (error) {
    handleError(error, $t('folder_move_failed'));
  }

  if (moved) {
    await onDone();
  }
};

export const getFolderPasteAction = ($t: MessageFormatter, options: PasteOptions): ActionItem | undefined => {
  const cut = folderClipboard.forUser(authManager.user.id);
  if (!cut || !getPasteTarget(cut.folder, options.into)) {
    return;
  }

  return { title: $t('folder_paste'), icon: mdiContentPaste, onAction: () => pasteFolder($t, options) };
};

type DeleteOptions = {
  path: string;
  /** the folder relative to the library */
  folder: string;
  name: string;
  /** the folder has files in the locked folder, which can only be reached with the PIN */
  hasLocked: boolean;
  isElevated: boolean;
  onDone: () => unknown;
};

const FOLDER_DELETE_BATCH = 500;

/** Removes the files of a folder and its subfolders: into the trash, those in the locked folder for good */
export const getFolderDeleteAction = (
  $t: MessageFormatter,
  { path, folder, name, hasLocked, isElevated, onDone }: DeleteOptions,
): ActionItem => ({
  title: $t('folder_delete'),
  icon: mdiDeleteOutline,
  color: 'danger',
  onAction: async () => {
    let removed = false;
    try {
      const ordinary = await getFolderAssetIds({ path });
      const locked =
        hasLocked && isElevated ? await getFolderAssetIds({ path, visibility: AssetVisibility.Locked }) : [];
      if (ordinary.length + locked.length === 0) {
        toastManager.primary($t('folder_visibility_empty'));
        return;
      }

      // without a trash the files cannot be put back either
      const toTrash = featureFlagsManager.value.trash;
      const permanently = toTrash ? locked.length : locked.length + ordinary.length;
      const trashed = toTrash ? ordinary.length : 0;
      const prompt = [
        trashed > 0 ? $t('folder_delete_confirmation', { values: { folder: name, count: trashed } }) : '',
        permanently > 0 ? $t('folder_delete_permanently', { values: { folder: name, count: permanently } }) : '',
      ]
        .filter(Boolean)
        .join(' ');
      const confirmed = await modalManager.showDialog({
        title: $t('folder_delete'),
        prompt,
        confirmText: $t('delete'),
        confirmColor: 'danger',
        icon: mdiDeleteOutline,
      });
      if (!confirmed) {
        return;
      }

      removed = true;
      const deleted: string[] = [];
      for (const [ids, force] of [
        [ordinary, !toTrash],
        [locked, true],
      ] as const) {
        for (const batch of chunk(ids, FOLDER_DELETE_BATCH)) {
          await deleteAssets({ assetBulkDeleteDto: { ids: batch, force } });
          deleted.push(...batch);
        }
      }

      const cut = folderClipboard.forUser(authManager.user.id);
      if (cut && (cut.folder === folder || cut.folder.startsWith(`${folder}/`))) {
        folderClipboard.clear();
      }

      eventManager.emit('AssetsDelete', deleted);
      toastManager.primary(
        [
          trashed > 0 ? $t('assets_trashed_count', { values: { count: trashed } }) : '',
          permanently > 0 ? $t('assets_permanently_deleted_count', { values: { count: permanently } }) : '',
        ]
          .filter(Boolean)
          .join('. '),
      );
    } catch (error) {
      handleError(error, $t('folder_delete_failed'));
    }

    // a failure halfway through still leaves the page out of date
    if (removed) {
      await onDone();
    }
  },
});

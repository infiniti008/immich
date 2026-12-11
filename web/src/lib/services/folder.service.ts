import { handleError } from '#lib/utils/handle-error.ts';
import { AssetVisibility, getFolderAssetIds, updateAssets } from '@immich/sdk';
import { modalManager, toastManager, type ActionItem } from '@immich/ui';
import { mdiLockOpenVariantOutline, mdiLockOutline } from '@mdi/js';
import { chunk } from 'lodash-es';
import type { MessageFormatter } from 'svelte-i18n';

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

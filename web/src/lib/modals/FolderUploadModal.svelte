<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { uploadManager } from '#lib/managers/upload-manager.svelte.ts';
  import { uploadToFolder } from '#lib/services/folder.service.ts';
  import { openFilePicker } from '#lib/utils/file-uploader.ts';
  import { isFolderPath, matchSubfolder } from '#lib/utils/folder-tree.ts';
  import { joinPaths, type TreeNode } from '#lib/utils/tree-utils.ts';
  import { FormModal, Text } from '@immich/ui';
  import { mdiTrayArrowUp } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    tree: TreeNode;
    /** the open folder relative to the library, '' for the library itself */
    folder: string;
    isElevated: boolean;
    onClose: () => void;
  };

  const { tree, folder, isElevated, onClose }: Props = $props();

  let subfolder = $state('');
  // svelte-ignore state_referenced_locally
  let isLockedAssets = $state(!!tree.hasLocked && !tree.hasOrdinary);

  const name = $derived(subfolder.trim().replaceAll(/^\/+|\/+$/g, ''));
  const matched = $derived(name ? matchSubfolder(tree, name) : '');
  const target = $derived(joinPaths(folder, matched));
  const isValid = $derived(target !== '' && isFolderPath(target));

  const onSubmit = () => {
    if (!isValid) {
      return;
    }

    const destination = { path: joinPaths(tree.path, matched), folder: target, isLockedAssets };
    // the browser only opens the file picker straight from the click
    const picker = openFilePicker({ extensions: uploadManager.getExtensions() });
    onClose();
    void picker.then((files) => uploadToFolder(files, destination));
  };
</script>

<FormModal
  size="small"
  title={$t('upload_to_folder')}
  submitText={$t('upload_to_folder_choose_files')}
  icon={mdiTrayArrowUp}
  disabled={!isValid}
  {onClose}
  {onSubmit}
>
  <SettingInputField
    inputType={SettingInputFieldType.TEXT}
    label={folder ? $t('upload_to_folder_subfolder') : $t('upload_to_folder_new_folder')}
    bind:value={subfolder}
  />
  {#if name && !isFolderPath(target)}
    <Text size="small" color="danger" class="mb-2">{$t('upload_to_folder_invalid_name')}</Text>
  {:else if target}
    <Text size="small" class="mb-2">{$t('upload_to_folder_destination', { values: { folder: target } })}</Text>
  {/if}
  {#if isElevated}
    <SettingSwitch title={$t('upload_to_folder_as_locked')} bind:checked={isLockedAssets} />
  {/if}
</FormModal>

<script lang="ts">
  import { runFolderMove, type FolderMoveResult } from '#lib/utils/folder-move.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { moveFolderBatch } from '@immich/sdk';
  import { Button, Modal, ModalBody, ModalFooter, Text } from '@immich/ui';
  import { mdiFolderMove } from '@mdi/js';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';

  type Props = {
    from: string;
    to: string;
    /** from the preview: files filed before this moment are moved */
    before: string;
    total: number;
    onClose: (result?: FolderMoveResult) => void;
  };

  const { from, to, before, total, onClose }: Props = $props();

  let moved = $state(0);
  let failed = $state(0);
  let stopping = $state(false);
  const percent = $derived(total > 0 ? Math.min(100, Math.round(((moved + failed) / total) * 100)) : 0);

  onMount(() => {
    void (async () => {
      try {
        const result = await runFolderMove(
          (afterId) => moveFolderBatch({ folderMoveDto: { from, to, before, afterId } }),
          {
            onProgress: (done, notDone) => {
              moved = done;
              failed = notDone;
            },
            isCancelled: () => stopping,
          },
        );
        onClose(result);
      } catch (error) {
        handleError(error, $t('folder_move_failed'));
        // what was moved before the failure stays moved
        onClose();
      }
    })();
  });
</script>

<Modal
  size="small"
  title={$t('folder_move_title')}
  icon={mdiFolderMove}
  closeOnEsc={false}
  closeOnBackdropClick={false}
  onClose={() => (stopping = true)}
>
  <ModalBody>
    <Text class="mb-2">{$t('folder_move_progress', { values: { moved: moved + failed, total } })}</Text>
    <div class="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
      <div class="h-full bg-primary transition-all" style:width="{percent}%"></div>
    </div>
    <Text size="small" color="muted" class="mt-3">{$t('folder_move_keep_open')}</Text>
  </ModalBody>
  <ModalFooter>
    <Button color="secondary" shape="rectangle" fullWidth disabled={stopping} onclick={() => (stopping = true)}>
      {$t('folder_move_stop')}
    </Button>
  </ModalFooter>
</Modal>

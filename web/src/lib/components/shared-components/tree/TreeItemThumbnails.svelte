<script lang="ts">
  import type { TreeNode } from '#lib/utils/tree-utils.ts';
  import { ContextMenuButton, Icon, type ActionItem } from '@immich/ui';
  import { mdiFolderLock } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    items: TreeNode[];
    icon: string;
    onClick: (path: string) => void;
    /** what can be done with a folder, in a menu on its card */
    getActions?: (item: TreeNode) => ActionItem[];
  }

  let { items, icon, onClick, getActions }: Props = $props();
</script>

{#if items.length > 0}
  <div
    class="grid w-full grid-cols-2 gap-2 rounded-2xl border border-gray-100 bg-gray-50 sm:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8 dark:border-gray-900 dark:bg-immich-dark-gray/50"
  >
    <!-- eslint-disable-next-line svelte/require-each-key -->
    {#each items as item}
      {const actions = getActions?.(item) ?? []}
      <div class="group relative">
        <button
          class="flex w-full flex-col place-items-center gap-2 rounded-xl px-4 py-2 hover:bg-immich-primary/10 dark:hover:bg-immich-primary/40"
          onclick={() => onClick(item.value)}
          title={item.value}
          type="button"
        >
          <Icon icon={item.hasLocked && !item.hasOrdinary ? mdiFolderLock : icon} class="text-primary" size="64" />
          <p class="w-full overflow-clip text-sm text-nowrap text-ellipsis whitespace-pre-wrap dark:text-gray-200">
            {item.value}
          </p>
        </button>
        {#if actions.length > 0}
          <div
            class="absolute inset-e-1 top-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <ContextMenuButton
              translations={{ open_menu: $t('folder_options') }}
              position="top-left"
              variant="ghost"
              items={actions}
            />
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/if}

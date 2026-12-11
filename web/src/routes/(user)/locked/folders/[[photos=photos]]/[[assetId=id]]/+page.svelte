<script lang="ts">
  import OnEvents from '#lib/components/OnEvents.svelte';
  import UserPageLayout, { headerId } from '#lib/components/layouts/UserPageLayout.svelte';
  import EmptyPlaceholder from '#lib/components/shared-components/EmptyPlaceholder.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import GalleryViewer from '#lib/components/shared-components/gallery-viewer/GalleryViewer.svelte';
  import TreeBreadcrumbs from '#lib/components/shared-components/tree/TreeBreadcrumbs.svelte';
  import TreeItemThumbnails from '#lib/components/shared-components/tree/TreeItemThumbnails.svelte';
  import TreeItems from '#lib/components/shared-components/tree/TreeItems.svelte';
  import Sidebar from '#lib/components/sidebar/Sidebar.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import ChangeDate from '#lib/components/timeline/actions/ChangeDateAction.svelte';
  import ChangeLocation from '#lib/components/timeline/actions/ChangeLocationAction.svelte';
  import DeleteAssets from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import SetVisibilityAction from '#lib/components/timeline/actions/SetVisibilityAction.svelte';
  import SkipLink from '#lib/elements/SkipLink.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import type { Viewport } from '#lib/managers/timeline-manager/types.ts';
  import { forgetFolderQueries } from '#lib/queries/view.query.ts';
  import { Route } from '#lib/route.ts';
  import { getFolderVisibilityAction } from '#lib/services/folder.service.ts';
  import { getUserActions } from '#lib/services/user.service.ts';
  import { isAssetViewerRoute } from '#lib/utils/navigation.ts';
  import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { getParentPath, joinPaths } from '#lib/utils/tree-utils.ts';
  import { IconButton, Text, type ActionItem } from '@immich/ui';
  import {
    mdiDotsVertical,
    mdiFolder,
    mdiFolderHome,
    mdiFolderOutline,
    mdiImageMultipleOutline,
    mdiSelectAll,
  } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { afterNavigate, beforeNavigate, goto, refreshAll } from '$app/navigation';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const viewport: Viewport = $state({ width: 0, height: 0 });

  const getLinkForPath = (path: string) => Route.lockedFolders({ path });
  const navigateToView = (path: string) => goto(getLinkForPath(path), { reset: false });

  const reload = async () => {
    assetMultiSelectManager.clear();
    await refreshAll();
  };

  // the folder may be gone afterwards, so step out of it
  const leaveFolder = async () => {
    await navigateToView(data.tree.parent?.path ?? getParentPath(data.tree.path));
    await reload();
  };

  // files may have been unlocked here, and the ordinary folders page keeps what it loaded before
  beforeNavigate(forgetFolderQueries);

  afterNavigate(({ from, to, shallow, type }) => {
    if (shallow && type === 'goto') {
      return;
    }

    assetMultiSelectManager.clear();
    // the viewer can delete a file or take it out of the locked folder
    if (isAssetViewerRoute(from) && !isAssetViewerRoute(to)) {
      void refreshAll();
    }
  });

  const AllLocked = $derived<ActionItem>({
    title: $t('all'),
    icon: mdiImageMultipleOutline,
    onAction: () => goto(Route.locked()),
  });
  const FolderVisibility = $derived(
    data.tree.parent
      ? getFolderVisibilityAction($t, {
          path: data.tree.path,
          name: data.tree.value,
          unlock: true,
          onDone: leaveFolder,
        })
      : undefined,
  );
  const { LockSession } = $derived(getUserActions($t));
  const actions = $derived([AllLocked, ...(FolderVisibility ? [FolderVisibility] : []), LockSession]);
</script>

<OnEvents onSessionLocked={() => goto(Route.photos())} onAssetsDelete={reload} />

<UserPageLayout title={data.meta.title} {actions}>
  {#snippet sidebar()}
    <Sidebar>
      <SkipLink target={`#${headerId}`} text={$t('skip_to_folders')} breakpoint="md" />
      <section>
        <Text class="mb-4 ps-4" size="small">{$t('explorer')}</Text>
        <div class="h-full">
          <TreeItems
            icons={{ default: mdiFolderOutline, active: mdiFolder }}
            tree={data.root}
            active={data.tree.path}
            getLink={getLinkForPath}
          />
        </div>
      </section>
    </Sidebar>
  {/snippet}

  <TreeBreadcrumbs node={data.tree} icon={mdiFolderHome} title={$t('folders')} getLink={getLinkForPath} />

  <section class="mt-2 h-[calc(100%-(--spacing(25)))] immich-scrollbar overflow-auto">
    <TreeItemThumbnails
      items={data.tree.children}
      icon={mdiFolder}
      onClick={(name) => navigateToView(joinPaths(data.tree.path, name))}
    />

    {#if data.pathAssets && data.pathAssets.length > 0}
      <div bind:clientHeight={viewport.height} bind:clientWidth={viewport.width} class="mt-2">
        <GalleryViewer
          assets={data.pathAssets}
          assetInteraction={assetMultiSelectManager}
          {viewport}
          showAssetName={true}
          pageHeaderOffset={54}
          onReload={reload}
          allowDeletion={false}
        />
      </div>
    {:else if data.tree.children.length === 0}
      <EmptyPlaceholder text={$t('no_locked_photos_message')} title={$t('nothing_here_yet')} class="mx-auto mt-10" />
    {/if}
  </section>
</UserPageLayout>

{#if assetMultiSelectManager.selectionActive}
  <div class="fixed inset-s-0 top-0 w-full">
    <AssetSelectControlBar>
      <IconButton
        shape="round"
        color="secondary"
        variant="ghost"
        aria-label={$t('select_all')}
        icon={mdiSelectAll}
        onclick={() =>
          assetMultiSelectManager.selectAssets((data.pathAssets ?? []).map((asset) => toTimelineAsset(asset)))}
      />
      <SetVisibilityAction unlock onVisibilitySet={reload} />
      <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
        <DownloadAction menuItem />
        <ChangeDate menuItem />
        <ChangeLocation menuItem />
        <DeleteAssets menuItem force onAssetDelete={reload} />
      </ButtonContextMenu>
    </AssetSelectControlBar>
  </div>
{/if}

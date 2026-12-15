<script lang="ts">
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import OnEvents from '#lib/components/OnEvents.svelte';
  import type { Action } from '#lib/components/asset-viewer/actions/action.ts';
  import UserPageLayout, { headerId } from '#lib/components/layouts/UserPageLayout.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import GalleryViewer from '#lib/components/shared-components/gallery-viewer/GalleryViewer.svelte';
  import TreeBreadcrumbs from '#lib/components/shared-components/tree/TreeBreadcrumbs.svelte';
  import TreeItemThumbnails from '#lib/components/shared-components/tree/TreeItemThumbnails.svelte';
  import TreeItems from '#lib/components/shared-components/tree/TreeItems.svelte';
  import Sidebar from '#lib/components/sidebar/Sidebar.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import ChangeDate from '#lib/components/timeline/actions/ChangeDateAction.svelte';
  import ChangeDescription from '#lib/components/timeline/actions/ChangeDescriptionAction.svelte';
  import ChangeLocation from '#lib/components/timeline/actions/ChangeLocationAction.svelte';
  import DeleteAssets from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import FavoriteAction from '#lib/components/timeline/actions/FavoriteAction.svelte';
  import SetVisibilityAction from '#lib/components/timeline/actions/SetVisibilityAction.svelte';
  import { AssetAction } from '#lib/constants.ts';
  import Dropdown from '#lib/elements/Dropdown.svelte';
  import SkipLink from '#lib/elements/SkipLink.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import type { Viewport } from '#lib/managers/timeline-manager/types.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetBulkActions } from '#lib/services/asset.service.ts';
  import {
    getFolderCutAction,
    getFolderDeleteAction,
    getFolderPasteAction,
    getFolderUploadAction,
    getFolderVisibilityAction,
    getUploadFolder,
    refreshFolders,
  } from '#lib/services/folder.service.ts';
  import { getUserActions } from '#lib/services/user.service.ts';
  import { folderClipboard } from '#lib/stores/folder-clipboard.svelte.ts';
  import { FolderSortBy, folderSortBy } from '#lib/stores/preferences.store.ts';
  import { setInFolders } from '#lib/utils/folder-cache.ts';
  import { getFolderName } from '#lib/utils/folder-move.ts';
  import { sortFolderAssets } from '#lib/utils/folder-sort.ts';
  import { isInsideLibrary } from '#lib/utils/folder-tree.ts';
  import { isAssetViewerRoute } from '#lib/utils/navigation.ts';
  import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { getParentPath, joinPaths, type TreeNode } from '#lib/utils/tree-utils.ts';
  import { AssetVisibility } from '@immich/sdk';
  import { ActionButton, Button, CommandPaletteDefaultProvider, IconButton, Text, type ActionItem } from '@immich/ui';
  import {
    mdiDotsVertical,
    mdiFolder,
    mdiFolderHome,
    mdiFolderOutline,
    mdiLockOpenOutline,
    mdiSelectAll,
    mdiSortAlphabeticalAscending,
    mdiSortCalendarAscending,
    mdiSortCalendarDescending,
  } from '@mdi/js';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const viewport: Viewport = $state({ width: 0, height: 0 });

  const assets = $derived(data.pathAssets && sortFolderAssets(data.pathAssets, $folderSortBy));
  const sortOptions = $derived({
    [FolderSortBy.Name]: { title: $t('file_name_text'), icon: mdiSortAlphabeticalAscending },
    [FolderSortBy.Newest]: { title: $t('newest_first'), icon: mdiSortCalendarDescending },
    [FolderSortBy.Oldest]: { title: $t('oldest_first'), icon: mdiSortCalendarAscending },
  });

  onMount(() => {
    setInFolders(true);
    return () => setInFolders(false);
  });
  let folderScrollContainer: HTMLElement | undefined = $state();
  let savedScrollTop = 0;
  let viewerChangedVisibility = false;

  const handleViewerAction = (action: Action) => {
    if (action.type === AssetAction.SET_VISIBILITY_LOCKED || action.type === AssetAction.SET_VISIBILITY_TIMELINE) {
      viewerChangedVisibility = true;
    }
  };

  const handleNavigateToFolder = (folderName: string) => navigateToView(joinPaths(data.tree.path, folderName));

  const getLinkForPath = (path: string) => Route.folders({ path });

  beforeNavigate(({ to, shallow, type }) => {
    if (shallow && type === 'goto') return;

    if (isAssetViewerRoute(to)) {
      savedScrollTop = folderScrollContainer?.scrollTop ?? 0;
    }
  });

  afterNavigate(({ from, to, shallow, type }) => {
    if (shallow && type === 'goto') return;

    assetMultiSelectManager.clear();

    if (isAssetViewerRoute(from) && folderScrollContainer) {
      folderScrollContainer.scrollTop = savedScrollTop;
    }
    // the viewer can lock or unlock a file
    if (viewerChangedVisibility && isAssetViewerRoute(from) && !isAssetViewerRoute(to)) {
      viewerChangedVisibility = false;
      void refreshFolders();
    }
  });

  const navigateToView = (path: string) => {
    return goto(getLinkForPath(path), { reset: false });
  };

  const triggerAssetUpdate = async () => {
    assetMultiSelectManager.clear();
    await refreshFolders();
  };

  const handleSetVisibility = () => {
    void triggerAssetUpdate();
  };

  const handleSelectAllAssets = () => {
    if (!data.pathAssets) {
      return;
    }

    assetMultiSelectManager.selectAssets(data.pathAssets.map((asset) => toTimelineAsset(asset)));
  };

  // the folder is not shown here any more, so step out of it
  const leaveFolder = async () => {
    await navigateToView(data.tree.parent?.path ?? getParentPath(data.tree.path));
    await refreshFolders();
  };

  const handleSessionLocked = () => {
    assetMultiSelectManager.clear();
    return data.tree.parent && !data.tree.hasOrdinary ? leaveFolder() : refreshFolders();
  };

  const ShowLocked = $derived<ActionItem>({
    title: $t('show_locked_folders'),
    icon: mdiLockOpenOutline,
    onAction: () => goto(Route.pinPrompt({ continue: page.url.pathname + page.url.search })),
  });
  const { LockSession } = $derived(getUserActions($t));

  // cutting, pasting and deleting, for the open folder and for the folders on its cards
  const getFolderActions = (node: TreeNode) => {
    const { isElevated } = data;
    const folder = getUploadFolder(node.path);
    if (folder === undefined) {
      return [];
    }

    const result: ActionItem[] = [];
    const paste = getFolderPasteAction($t, {
      into: folder,
      destination: folder ? getFolderName(folder) : $t('folder_library_top'),
      onDone: triggerAssetUpdate,
    });
    if (paste) {
      result.push(paste);
    }

    // the library itself is not a folder that can be moved or removed
    if (folder && (node.hasOrdinary || node.hasLocked)) {
      result.push(
        getFolderCutAction($t, { folder, path: node.path }),
        getFolderDeleteAction($t, {
          path: node.path,
          folder,
          name: getFolderName(folder),
          hasLocked: !!node.hasLocked,
          isElevated,
          // the open folder is gone, so step out of it
          onDone: node === data.tree ? leaveFolder : triggerAssetUpdate,
        }),
      );
    }
    return result;
  };

  const actions = $derived.by(() => {
    const { tree, isElevated } = data;
    const folder = { path: tree.path, name: tree.value };
    const result: ActionItem[] = [];
    const isMovable = isInsideLibrary(tree.path);
    const uploadFolder = getUploadFolder(tree.path);
    if (uploadFolder !== undefined) {
      result.push(getFolderUploadAction($t, { tree, folder: uploadFolder, isElevated }));
    }
    if (isMovable && tree.hasOrdinary) {
      // without the PIN a locked folder is gone from this page
      const onDone = isElevated ? triggerAssetUpdate : leaveFolder;
      result.push(getFolderVisibilityAction($t, { ...folder, onDone }));
    }
    if (isMovable && tree.hasLocked) {
      result.push(getFolderVisibilityAction($t, { ...folder, unlock: true, onDone: triggerAssetUpdate }));
    }
    result.push(...getFolderActions(tree), isElevated ? LockSession : ShowLocked);
    return result;
  });

  const cutFolder = $derived(folderClipboard.forUser(authManager.user.id));

  // locked files cannot go into albums or links and are deleted for good, so a selection with them has fewer actions
  const selectedLocked = $derived(
    assetMultiSelectManager.assets.filter((asset) => asset.visibility === AssetVisibility.Locked).length,
  );
  const onlyOrdinary = $derived(selectedLocked === 0);
  const onlyLocked = $derived(selectedLocked > 0 && selectedLocked === assetMultiSelectManager.assets.length);
</script>

<UserPageLayout title={data.meta.title} {actions}>
  {#snippet buttons()}
    {#if data.pathAssets && data.pathAssets.length > 1}
      <div class="ms-auto">
        <Dropdown
          position="bottom-right"
          options={Object.values(FolderSortBy)}
          selectedOption={$folderSortBy}
          onSelect={(sortBy) => ($folderSortBy = sortBy)}
          render={(sortBy) => sortOptions[sortBy]}
        />
      </div>
    {/if}
  {/snippet}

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

  <OnEvents
    onAssetsDelete={refreshFolders}
    onAssetEditsApplied={refreshFolders}
    onAssetsArchive={triggerAssetUpdate}
    onAssetsUnarchive={triggerAssetUpdate}
    onSessionLocked={handleSessionLocked}
  />

  {#if cutFolder}
    <div class="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-primary/10 px-4 py-2">
      <Text size="small">{$t('folder_cut_banner', { values: { folder: getFolderName(cutFolder.folder) } })}</Text>
      <Button size="small" variant="ghost" color="secondary" onclick={() => folderClipboard.clear()}>
        {$t('cancel')}
      </Button>
    </div>
  {/if}

  <TreeBreadcrumbs node={data.tree} icon={mdiFolderHome} title={$t('folders')} getLink={getLinkForPath} />

  <section
    class="mt-2 h-[calc(100%-(--spacing(25)))] immich-scrollbar overflow-auto"
    bind:this={folderScrollContainer}
    bind:clientHeight={viewport.height}
  >
    <TreeItemThumbnails
      items={data.tree.children}
      icon={mdiFolder}
      onClick={handleNavigateToFolder}
      getActions={getFolderActions}
    />

    <!-- Assets -->
    {#if assets && assets.length > 0}
      <div bind:clientWidth={viewport.width} class="mt-2">
        <GalleryViewer
          {assets}
          assetInteraction={assetMultiSelectManager}
          {viewport}
          showAssetName={true}
          showLockIcon={true}
          allowDeletion={onlyOrdinary}
          scrollElement={folderScrollContainer}
          onAction={handleViewerAction}
          onReload={triggerAssetUpdate}
        />
      </div>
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
        onclick={handleSelectAllAssets}
      />
      {#if onlyOrdinary}
        {const Actions = $derived(getAssetBulkActions($t))}
        <CommandPaletteDefaultProvider name={$t('assets')} actions={Object.values(Actions)} />
        <ActionButton action={Actions.CreateSharedLink} />
        <ActionButton action={Actions.AddToAlbum} />
        <FavoriteAction
          removeFavorite={assetMultiSelectManager.isAllFavorite}
          onFavorite={function handleFavoriteUpdate(ids, isFavorite) {
            if (data.pathAssets && data.pathAssets.length > 0) {
              for (const id of ids) {
                const asset = data.pathAssets.find((asset) => asset.id === id);
                if (asset) {
                  asset.isFavorite = isFavorite;
                }
              }
            }
          }}
        />

        <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
          <DownloadAction menuItem />
          <ChangeDate menuItem />
          <ChangeDescription menuItem />
          <ChangeLocation menuItem />
          <ActionMenuItem action={Actions.Archive} />
          <ActionMenuItem action={Actions.Unarchive} />
          <SetVisibilityAction menuItem onVisibilitySet={handleSetVisibility} />
          <ActionMenuItem action={Actions.Tag} />
          <DeleteAssets menuItem onAssetDelete={triggerAssetUpdate} onUndoDelete={triggerAssetUpdate} />
          <hr />

          <ActionMenuItem action={Actions.RegenerateThumbnailJob} />
          <ActionMenuItem action={Actions.RefreshMetadataJob} />
          <ActionMenuItem action={Actions.TranscodeVideoJob} />
        </ButtonContextMenu>
      {:else}
        <SetVisibilityAction unlock={onlyLocked} onVisibilitySet={handleSetVisibility} />
        <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
          <DownloadAction menuItem />
          <ChangeDate menuItem />
          <ChangeLocation menuItem />
          {#if onlyLocked}
            <DeleteAssets menuItem force onAssetDelete={triggerAssetUpdate} />
          {/if}
        </ButtonContextMenu>
      {/if}
    </AssetSelectControlBar>
  </div>
{/if}

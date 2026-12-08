<script lang="ts">
  import { createPreloadedQuery, queryClient } from '#lib/queries/client.ts';
  import {
    createPhotoSourceMutation,
    deletePhotoSourceMutation,
    getAdminConfigQuery,
    getPhotoSourceMovePreviewQuery,
    getPhotoSourcesQuery,
    updatePhotoSourceMutation,
  } from '#lib/queries/config-admin.query.ts';
  import { movePhotoSourceBatch, type PhotoSourceDto } from '@immich/sdk';
  import { Alert, Button, Field, Input } from '@immich/ui';
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { onDestroy } from 'svelte';
  import { locale, t } from 'svelte-i18n';

  const query = createQuery(getPhotoSourcesQuery);
  const update = createMutation(updatePhotoSourceMutation);
  const create = createMutation(createPhotoSourceMutation);
  const remove = createMutation(deletePhotoSourceMutation);
  let removing = $state<string>();
  const config = createPreloadedQuery(getAdminConfigQuery);
  const routingActive = $derived(
    config.data.storageTemplate.enabled && config.data.storageTemplate.template.includes('storageSource'),
  );

  let editing = $state<string>();
  let creating = $state(false);
  let createdValue = $state<string>();
  let name = $state('');
  let folder = $state('');
  let moveSource = $state<string>();
  let moving = $state(false);
  let moveError = $state(false);
  let moveResult = $state<{ moved: number; failed: number }>();
  let moveRequest: AbortController | undefined;
  const preview = createQuery(() => getPhotoSourceMovePreviewQuery(moveSource));
  const movePlan = $derived(routingActive && preview.isSuccess && !preview.isFetching ? preview.data : undefined);
  const moveCount = $derived(movePlan?.folders.reduce((count, row) => count + row.count, 0) ?? 0);
  const saving = $derived(create.isPending || update.isPending || remove.isPending);
  const dateFormatter = $derived(
    new Intl.DateTimeFormat($locale ?? undefined, { dateStyle: 'medium', timeStyle: 'short' }),
  );

  function edit(source: PhotoSourceDto) {
    moveSource = undefined;
    createdValue = undefined;
    creating = false;
    name = source.name;
    folder = source.folder;
    editing = source.id;
  }

  function startCreate() {
    moveSource = undefined;
    editing = undefined;
    creating = true;
    createdValue = undefined;
    name = '';
    folder = '';
  }

  function save() {
    if (saving || moving) {
      return;
    }

    const photoSourceUpdateDto = { name: name.trim(), folder: folder.trim() };
    if (creating) {
      create.mutate([{ photoSourceUpdateDto }], {
        onSuccess: ({ id, addresses }) => {
          createdValue = query.data?.direct ? `X-Photo-Source: ${id}` : addresses[0];
          creating = false;
        },
      });
      return;
    }

    if (!editing) {
      return;
    }

    update.mutate([{ sourceId: editing, photoSourceUpdateDto }], {
      onSuccess: () => (editing = undefined),
    });
  }

  function startRemove(sourceId: string) {
    createdValue = undefined;
    editing = undefined;
    creating = false;
    moveSource = undefined;
    removing = sourceId;
  }

  function confirmRemove(sourceId: string) {
    if (saving || moving) {
      return;
    }

    remove.mutate([{ sourceId }], { onSuccess: () => (removing = undefined) });
  }

  function startMove(sourceId: string) {
    createdValue = undefined;
    moveResult = undefined;
    moveError = false;
    moveSource = sourceId;
  }

  async function move(sourceId: string) {
    const plan = movePlan;
    if (moving || saving || !plan || moveCount === 0 || moveSource !== sourceId) {
      return;
    }

    const { destination, before } = plan;
    const controller = new AbortController();
    moveRequest = controller;
    moving = true;
    moveResult = { moved: 0, failed: 0 };
    moveError = false;
    let afterId: string | null = null;
    try {
      do {
        const result = await movePhotoSourceBatch(
          { sourceId, photoSourceMoveDto: { destination, before, afterId: afterId ?? undefined } },
          { signal: controller.signal },
        );
        moveResult.moved += result.moved;
        moveResult.failed += result.failed;
        afterId = result.nextId;
      } while (afterId && !controller.signal.aborted);
    } catch {
      moveError = !controller.signal.aborted;
    } finally {
      moving = false;
      moveRequest = undefined;
      await queryClient.invalidateQueries({ queryKey: getPhotoSourcesQuery().queryKey });
    }
  }

  onDestroy(() => moveRequest?.abort());
</script>

{#snippet sourceEditor(source: PhotoSourceDto | undefined)}
  <form
    class="flex flex-col gap-3"
    onsubmit={(event) => {
      event.preventDefault();
      save();
    }}
  >
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label={$t('admin.photo_source_name')}>
        <Input bind:value={name} maxlength={100} required disabled={saving} />
      </Field>
      <Field label={$t('admin.photo_source_folder')}>
        <Input bind:value={folder} required disabled={saving} />
      </Field>
    </div>
    {#if source}
      <p class="text-sm">{$t('admin.photo_source_edit_hint')}</p>
    {/if}
    <div class="flex flex-wrap justify-end gap-2">
      <Button
        variant="outline"
        disabled={saving}
        onclick={() => {
          editing = undefined;
          creating = false;
        }}
      >
        {$t('cancel')}
      </Button>
      <Button
        type="submit"
        disabled={saving ||
          !name.trim() ||
          !folder.trim() ||
          (name.trim() === source?.name && folder.trim() === source.folder)}
      >
        {$t('save')}
      </Button>
    </div>
  </form>
{/snippet}

<div class="mt-4 flex flex-col gap-3">
  {#if query.isPending}
    <p role="status">{$t('loading')}</p>
  {:else if query.isError}
    <div class="flex flex-wrap items-center gap-3" role="alert">
      <p>{$t('admin.photo_sources_unavailable')}</p>
      <Button size="small" variant="outline" onclick={() => query.refetch()}>{$t('retry')}</Button>
    </div>
  {:else}
    {#if !routingActive}
      <Alert color="warning" title={$t('admin.photo_sources_template_inactive')} />
    {/if}
    {#if query.data.canCreate}
      {#if creating}
        <div class="rounded-xl border border-primary/20 p-4">
          {@render sourceEditor(undefined)}
        </div>
      {:else}
        <div class="flex justify-end">
          <Button onclick={startCreate} disabled={saving || moving}>{$t('admin.photo_source_add')}</Button>
        </div>
      {/if}
    {/if}
    {#if createdValue}
      <div class="rounded-xl border border-primary/20 p-4" role="status">
        <p>{$t(query.data.direct ? 'admin.photo_source_created_direct' : 'admin.photo_source_created')}</p>
        <code class="break-all">{createdValue}</code>
      </div>
    {/if}
    {#each query.data.sources as source (source.id)}
      <article class="rounded-xl border border-primary/20 p-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="font-semibold wrap-break-word">{source.name}</h3>
            <code class="text-sm">{source.id}</code>
          </div>
          <div class="flex flex-wrap gap-2">
            {#if routingActive && source.foldersToMove.length > 0 && moveSource !== source.id}
              <Button
                size="small"
                variant="outline"
                disabled={saving || moving || creating || Boolean(editing)}
                onclick={() => startMove(source.id)}
              >
                {$t('admin.photo_source_move')}
              </Button>
            {/if}
            {#if editing !== source.id}
              <Button
                size="small"
                variant="outline"
                disabled={saving || moving}
                aria-label={`${$t('edit')}: ${source.name}`}
                onclick={() => edit(source)}
              >
                {$t('edit')}
              </Button>
            {/if}
            {#if removing !== source.id}
              <Button
                size="small"
                variant="outline"
                color="danger"
                disabled={saving || moving}
                aria-label={`${$t('delete')}: ${source.name}`}
                onclick={() => startRemove(source.id)}
              >
                {$t('delete')}
              </Button>
            {/if}
          </div>
        </div>

        <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div class="min-w-0">
            {#if query.data.direct}
              <dt class="font-medium">{$t('admin.photo_source_header')}</dt>
              <dd><code class="break-all">X-Photo-Source: {source.id}</code></dd>
            {:else}
              <dt class="font-medium">{$t('admin.photo_source_addresses')}</dt>
              {#each source.addresses as address (address)}
                <dd><code class="break-all">{address}</code></dd>
              {:else}
                <dd>—</dd>
              {/each}
            {/if}
          </div>
          <div class="min-w-0">
            <dt class="font-medium">{$t('admin.photo_source_folder')}</dt>
            <dd class="wrap-break-word">{source.folder}</dd>
          </div>
          <div>
            <dt class="font-medium">{$t('admin.photo_source_last_upload')}</dt>
            <dd>
              {#if source.lastUploadAt}
                <time datetime={source.lastUploadAt}>{dateFormatter.format(new Date(source.lastUploadAt))}</time>
              {:else}
                {$t('never')}
              {/if}
            </dd>
          </div>
          {#if source.foldersToMove.length > 0}
            <div class="min-w-0">
              <dt class="font-medium">{$t('admin.photo_source_folders_to_move')}</dt>
              <dd>
                <ul>
                  {#each source.foldersToMove as row (row.folder)}
                    <li class="wrap-break-word">{row.folder} — {row.count}</li>
                  {/each}
                </ul>
              </dd>
            </div>
          {/if}
        </dl>

        {#if removing === source.id}
          <div class="mt-4 flex flex-col gap-3 border-t border-primary/20 pt-4">
            <p>{$t('admin.photo_source_delete_confirm')}</p>
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={saving} onclick={() => (removing = undefined)}>
                {$t('cancel')}
              </Button>
              <Button color="danger" disabled={saving || moving} onclick={() => confirmRemove(source.id)}>
                {$t('delete')}
              </Button>
            </div>
          </div>
        {/if}
        {#if editing === source.id}
          <div class="mt-4 border-t border-primary/20 pt-4">
            {@render sourceEditor(source)}
            {#if source.previousFolders.length > 0}
              <details class="mt-3 text-sm">
                <summary>{$t('admin.photo_source_previous_folders')}</summary>
                <ul class="mt-2 list-inside list-disc">
                  {#each source.previousFolders as previous (previous)}
                    <li class="wrap-break-word">{previous}</li>
                  {/each}
                </ul>
              </details>
            {/if}
          </div>
        {/if}
        {#if moveSource === source.id}
          <div class="mt-4 flex flex-col gap-3 border-t border-primary/20 pt-4">
            {#if !moving && (preview.isPending || preview.isFetching)}
              <p role="status">{$t('loading')}</p>
            {:else if preview.isError || moveError}
              <p role="alert">{$t('admin.photo_source_move_error')}</p>
            {/if}
            {#if moveResult}
              <p role="status">
                {$t('admin.photo_source_move_result', { values: { ...moveResult } })}
              </p>
            {/if}
            {#if movePlan && !moving}
              {#if moveCount}
                <p>
                  {$t('admin.photo_source_move_preview', {
                    values: { count: moveCount, folder: movePlan.destination },
                  })}
                </p>
                <ul class="list-inside list-disc text-sm">
                  {#each movePlan.folders as row (row.folder)}
                    <li>{row.folder} — {row.count}</li>
                  {/each}
                </ul>
              {:else if !moveResult}
                <p>{$t('admin.photo_source_move_empty')}</p>
              {/if}
            {/if}
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={moving} onclick={() => (moveSource = undefined)}>
                {$t('close')}
              </Button>
              {#if preview.isError && !moving}
                <Button variant="outline" disabled={preview.isFetching} onclick={() => preview.refetch()}>
                  {$t('retry')}
                </Button>
              {/if}
              {#if movePlan && moveCount}
                <Button disabled={moving || saving} onclick={() => move(source.id)}>
                  {$t('admin.photo_source_move_confirm')}
                </Button>
              {/if}
            </div>
          </div>
        {/if}
      </article>
    {:else}
      <p class="text-sm">{$t('admin.photo_sources_empty')}</p>
    {/each}
  {/if}
</div>

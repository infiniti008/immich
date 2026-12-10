<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import {
    getSwitchOptionsQuery,
    switchAccountMutation,
    switchBackMutation,
  } from '#lib/queries/account-switch.query.ts';
  import { Button, Icon } from '@immich/ui';
  import { mdiAccountArrowLeft, mdiAccountSwitch } from '@mdi/js';
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { t } from 'svelte-i18n';

  const query = createQuery(() => getSwitchOptionsQuery(authManager.user.id));
  const switchTo = createMutation(switchAccountMutation);
  const back = createMutation(switchBackMutation);
  // stays disabled after a success too, while the page is reloading
  const busy = $derived(switchTo.isPending || switchTo.isSuccess || back.isPending || back.isSuccess);
  const accounts = $derived(query.data?.accounts ?? []);
  const returnTo = $derived(query.data?.returnTo);
</script>

{#if returnTo || accounts.length > 0}
  <div class="mx-4 mt-2 flex flex-col gap-1 bg-white p-3 dark:bg-immich-dark-primary/10">
    {#if returnTo}
      <Button size="small" shape="round" disabled={busy} onclick={() => back.mutate([])}>
        <div class="flex place-content-center place-items-center gap-2 px-2 text-center">
          <Icon icon={mdiAccountArrowLeft} size="18" aria-hidden />
          {$t('account_switch_back', { values: { name: returnTo.name } })}
        </div>
      </Button>
    {/if}
    {#if accounts.length > 0}
      <p class="px-2 text-xs text-gray-500 dark:text-immich-dark-fg">{$t('account_switch_family')}</p>
      <div class="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {#each accounts as account (account.id)}
          <Button
            size="small"
            shape="round"
            variant="ghost"
            color="secondary"
            disabled={busy}
            onclick={() => switchTo.mutate([{ switchAccountDto: { userId: account.id } }])}
          >
            <div class="flex place-items-center gap-2 px-2">
              <Icon icon={mdiAccountSwitch} size="18" aria-hidden />
              {account.name}
            </div>
          </Button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

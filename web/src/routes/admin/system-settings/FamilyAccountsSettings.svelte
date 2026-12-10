<script lang="ts">
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { getFamilyAccountsQuery, updateFamilyAccountsMutation } from '#lib/queries/account-switch.query.ts';
  import { Button } from '@immich/ui';
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { t } from 'svelte-i18n';

  const query = createQuery(getFamilyAccountsQuery);
  const update = createMutation(updateFamilyAccountsMutation);

  function toggle(userId: string, family: boolean) {
    const userIds = (query.data?.accounts ?? [])
      .filter((account) => (account.id === userId ? family : account.family))
      .map(({ id }) => id);
    update.mutate([{ familyAccountsUpdateDto: { userIds } }]);
  }
</script>

<div class="mt-4 flex flex-col gap-3">
  {#if query.isPending}
    <p role="status">{$t('loading')}</p>
  {:else if query.isError}
    <div class="flex flex-wrap items-center gap-3" role="alert">
      <p>{$t('admin.family_accounts_unavailable')}</p>
      <Button size="small" variant="outline" onclick={() => query.refetch()}>{$t('retry')}</Button>
    </div>
  {:else}
    <p class="text-sm dark:text-immich-dark-fg">{$t('admin.family_accounts_hint')}</p>
    {#each query.data.accounts as account (account.id)}
      <div class="rounded-xl border border-primary/20 p-4">
        <SettingSwitch
          title={account.name}
          subtitle={account.email}
          checked={account.family}
          disabled={update.isPending}
          onToggle={(family) => toggle(account.id, family)}
        />
      </div>
    {:else}
      <p>{$t('admin.family_accounts_empty')}</p>
    {/each}
  {/if}
</div>

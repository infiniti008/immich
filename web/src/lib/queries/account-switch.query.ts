import { asMutation, queryClient } from '#lib/queries/client.ts';
import { announceAccountSwitch } from '#lib/utils/account-switch.ts';
import { getFamilyAccounts, getSwitchOptions, switchAccount, switchBack, updateFamilyAccounts } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getSwitchOptionsQuery = (userId: string) =>
  queryOptions({
    queryKey: ['account-switch', userId],
    queryFn: ({ signal }) => getSwitchOptions({ signal }),
    staleTime: 0,
  });

export const getFamilyAccountsQuery = () =>
  queryOptions({
    queryKey: ['account-switch', 'family'],
    queryFn: ({ signal }) => getFamilyAccounts({ signal }),
    staleTime: 0,
  });

export const updateFamilyAccountsMutation = () =>
  asMutation(updateFamilyAccounts, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['account-switch'] }),
    meta: { success: { toast: 'settings_saved' }, error: { toast: 'errors.unable_to_save_settings' } },
  });

export const switchAccountMutation = () =>
  asMutation(switchAccount, {
    onSuccess: announceAccountSwitch,
    meta: { error: { toast: 'account_switch_failed' } },
  });

export const switchBackMutation = () =>
  asMutation(switchBack, {
    onSuccess: announceAccountSwitch,
    meta: { error: { toast: 'account_switch_failed' } },
  });

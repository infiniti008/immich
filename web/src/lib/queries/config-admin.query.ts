import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { asMutation, queryClient } from '#lib/queries/client.ts';
import { getPublicConfigQuery } from '#lib/queries/config-public.query.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import {
  createPhotoSource,
  deletePhotoSource,
  getAdminConfig,
  getAdminConfigDefaults,
  getPhotoSourceMovePreview,
  getPhotoSources,
  updateAdminConfig,
  updatePhotoSource,
  type AdminConfigDto,
} from '@immich/sdk';
import { toastManager } from '@immich/ui';
import { mutationOptions, queryOptions } from '@tanstack/svelte-query';
import { isEqual } from 'lodash-es';

export const getAdminConfigQuery = () =>
  queryOptions({
    queryKey: ['config', 'admin'],
    queryFn: ({ signal }) => getAdminConfig({ signal }),
    gcTime: Infinity,
  });

export const getAdminConfigDefaultsQuery = () =>
  queryOptions({
    queryKey: ['config', 'admin', 'defaults'],
    queryFn: ({ signal }) => getAdminConfigDefaults({ signal }),
  });

export const getPhotoSourcesQuery = () =>
  queryOptions({
    queryKey: ['config', 'admin', 'photo-sources'],
    queryFn: ({ signal }) => getPhotoSources({ signal }),
    staleTime: 0,
  });

export const updatePhotoSourceMutation = () =>
  asMutation(updatePhotoSource, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: getPhotoSourcesQuery().queryKey }),
    meta: { success: { toast: 'settings_saved' }, error: { toast: 'errors.unable_to_save_settings' } },
  });

export const createPhotoSourceMutation = () =>
  asMutation(createPhotoSource, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: getPhotoSourcesQuery().queryKey }),
    meta: { success: { toast: 'settings_saved' }, error: { toast: 'errors.unable_to_save_settings' } },
  });

export const deletePhotoSourceMutation = () =>
  asMutation(deletePhotoSource, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: getPhotoSourcesQuery().queryKey }),
    meta: { success: { toast: 'settings_saved' }, error: { toast: 'errors.unable_to_save_settings' } },
  });

export const getPhotoSourceMovePreviewQuery = (sourceId?: string) =>
  queryOptions({
    queryKey: [...getPhotoSourcesQuery().queryKey, 'move', sourceId],
    enabled: Boolean(sourceId),
    queryFn: ({ signal }) => getPhotoSourceMovePreview({ sourceId: sourceId! }, { signal }),
    staleTime: 0,
  });

export const updateAdminConfigMutation = () =>
  mutationOptions({
    mutationFn: async (update: Partial<AdminConfigDto>) => {
      const config = await getAdminConfig();
      const adminConfigDto = { ...config, ...update };

      if (isEqual(config, adminConfigDto)) {
        return;
      }

      return updateAdminConfig({ adminConfigDto });
    },
    onSuccess: async (config) => {
      if (!config) {
        return;
      }

      queryClient.setQueryData(getAdminConfigQuery().queryKey, config);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getUserConfigQuery().queryKey }),
        queryClient.invalidateQueries({ queryKey: getPublicConfigQuery().queryKey }),
      ]);
      eventManager.emit('SystemConfigUpdate', config);

      const $t = await getFormatter();
      toastManager.primary($t('settings_saved'));
    },
    meta: { error: { toast: 'errors.unable_to_save_settings' } },
  });

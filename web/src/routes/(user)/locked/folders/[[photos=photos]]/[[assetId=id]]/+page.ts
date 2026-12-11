import { QueryParameter } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { TreeNode } from '#lib/utils/tree-utils.ts';
import { AssetVisibility, getAssetsByOriginalPath, getAuthStatus, getUniqueOriginalPaths } from '@immich/sdk';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

// Names of locked folders and files are private, so nothing here goes into the query cache
export const load = (async ({ url }) => {
  await authenticate(url);

  const { isElevated, pinCode } = await getAuthStatus();
  if (!isElevated || !pinCode) {
    redirect(307, Route.pinPrompt({ continue: url.pathname + url.search }));
  }

  const visibility = AssetVisibility.Locked;
  const [paths, $t] = await Promise.all([getUniqueOriginalPaths({ visibility }), getFormatter()]);

  const root = TreeNode.fromPaths(paths);
  root.collapse();
  const path = url.searchParams.get(QueryParameter.PATH);
  const tree = path ? root.traverse(path) : root;
  const pathAssets = tree.hasAssets ? await getAssetsByOriginalPath({ path: tree.path, visibility }) : null;

  return {
    root,
    tree,
    pathAssets,
    meta: {
      title: $t('locked_folder'),
    },
  };
}) satisfies PageLoad;

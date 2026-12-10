import { getPhotoFolderMovePreview, getPhotoFolders, movePhotoFolderBatch, Permission } from '@immich/sdk';
import { authenticate, BaseOptions, requirePermissions } from 'src/utils.js';

export interface FolderOptions {
  user?: string;
}

export interface MoveOptions extends FolderOptions {
  dryRun?: boolean;
}

// Folder names come from the user and the server, so they are compared as typed after trimming and slash cleanup
export const normalizeFolder = (value: string) =>
  value
    .trim()
    .split('/')
    .filter((segment) => segment.length > 0)
    .join('/')
    .normalize('NFC');

export const listFolders = async (options: BaseOptions, { user }: FolderOptions = {}) => {
  await authenticate(options);
  await requirePermissions([Permission.AdminConfigRead]);

  const { folders } = await getPhotoFolders({ user });
  for (const { folder, count } of folders) {
    console.log(`${count}\t${folder}`);
  }
};

export const moveFolder = async (from: string, to: string, options: BaseOptions, moveOptions: MoveOptions = {}) => {
  const source = normalizeFolder(from);
  const destination = normalizeFolder(to);
  if (!source || !destination) {
    console.error('Both the folder and the destination are required.');
    process.exit(1);
  }

  await authenticate(options);
  await requirePermissions(
    moveOptions.dryRun ? [Permission.AdminConfigRead] : [Permission.AdminConfigRead, Permission.AdminConfigUpdate],
  );

  const preview = await getPhotoFolderMovePreview({ $from: source, to: destination, user: moveOptions.user });
  const total = preview.folders.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) {
    console.log(`Nothing to move: no files are filed under "${source}".`);
    return;
  }

  console.log('Folders on the server (files keep their names; a name already taken gets a +1 suffix):');
  for (const { folder, target, count } of preview.folders) {
    console.log(`  ${folder} -> ${target} (${count} files)`);
  }

  if (moveOptions.dryRun) {
    console.log(`Would have moved ${total} files.`);
    return;
  }

  let moved = 0;
  let failed = 0;
  let afterId: string | undefined;
  do {
    const result = await movePhotoFolderBatch({
      photoFolderMoveDto: { from: source, to: destination, before: preview.before, afterId, user: moveOptions.user },
    });
    moved += result.moved;
    failed += result.failed;
    afterId = result.nextId ?? undefined;
    console.log(`Moved ${moved} of ${total} files${failed > 0 ? `, ${failed} failed` : ''}`);
  } while (afterId);

  if (failed === 0) {
    return;
  }

  console.error(`${failed} files could not be moved; run the command again to retry them.`);
  process.exitCode = 1;
};

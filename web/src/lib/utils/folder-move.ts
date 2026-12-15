import { isFolderPath } from '#lib/utils/folder-tree.ts';

export const getFolderName = (folder: string) => folder.split('/').at(-1) ?? folder;

/**
Where a cut folder lands when pasted into another folder ('' for the library itself), or nothing if that is not
possible: the folder is already there, or the destination lies in the folder itself.
*/
export const getPasteTarget = (cut: string, into: string) => {
  const target = into ? `${into}/${getFolderName(cut)}` : getFolderName(cut);
  if (target === cut || into === cut || into.startsWith(`${cut}/`)) {
    return;
  }

  return isFolderPath(target) ? target : undefined;
};

export type FolderMoveStep = (afterId?: string) => Promise<{ moved: number; failed: number; nextId: string | null }>;

export type FolderMoveResult = { moved: number; failed: number; cancelled: boolean };

/** Moves the files group by group, as the server takes them, until none is left or the user stops it */
export const runFolderMove = async (
  step: FolderMoveStep,
  { onProgress, isCancelled }: { onProgress: (moved: number, failed: number) => void; isCancelled: () => boolean },
): Promise<FolderMoveResult> => {
  let moved = 0;
  let failed = 0;
  let afterId: string | undefined;
  while (!isCancelled()) {
    const result = await step(afterId);
    moved += result.moved;
    failed += result.failed;
    onProgress(moved, failed);
    if (!result.nextId) {
      return { moved, failed, cancelled: false };
    }

    afterId = result.nextId;
  }

  return { moved, failed, cancelled: true };
};

import { chunk } from 'lodash-es';

const BATCH = 20;
const ROUNDS_WITHOUT_PROGRESS = 40;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The server files an upload into its folder in the background, a moment after the upload is done. Resolves with
// whether every file got there. It asks about the uploaded files only: listing the folder is megabytes when it is large.
export const waitForFiling = async (
  ids: string[],
  isFiled: (id: string) => Promise<boolean>,
  wait: (ms: number) => Promise<unknown> = sleep,
) => {
  const unfiled = async (list: string[]) => {
    const left: string[] = [];
    for (const batch of chunk(list, BATCH)) {
      const filed = await Promise.all(batch.map((id) => isFiled(id)));
      left.push(...batch.filter((_, index) => !filed[index]));
    }
    return left;
  };

  let pending = [...ids];
  let idle = 0;
  while (pending.length > 0 && idle < ROUNDS_WITHOUT_PROGRESS) {
    await wait(1000);
    const before = pending.length;
    // a large batch is only counted once some file of it is there: three are asked about, spread over the batch
    const probes = new Set([pending[0], pending[Math.floor(pending.length / 2)], pending.at(-1)!]);
    let anyFiled = pending.length <= BATCH;
    if (!anyFiled) {
      const answers = await Promise.all([...probes].map((id) => isFiled(id)));
      anyFiled = answers.some(Boolean);
    }
    if (anyFiled) {
      pending = await unfiled(pending);
    }
    idle = pending.length < before ? 0 : idle + 1;
  }

  return pending.length === 0;
};

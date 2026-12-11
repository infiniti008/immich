import { buildFolderTree, isInsideLibrary } from '#lib/utils/folder-tree.ts';

describe('buildFolderTree', () => {
  const find = (paths: string[], locked: string[], path: string) => buildFolderTree(paths, locked).traverse(path);

  it('should hold the ordinary folders alone without locked paths', () => {
    const root = buildFolderTree(['/data/a', '/data/b'], []);

    expect(root.traverse('/data/a').hasOrdinary).toBe(true);
    expect(root.traverse('/data/a').hasLocked).toBe(false);
  });

  it('should tell locked, ordinary and mixed folders apart', () => {
    const paths = ['/data/photos', '/data/photos/open'];
    const locked = ['/data/photos', '/data/photos/secret/2019'];

    expect(find(paths, locked, '/data/photos/open')).toMatchObject({ hasOrdinary: true, hasLocked: false });
    expect(find(paths, locked, '/data/photos/secret/2019')).toMatchObject({ hasOrdinary: false, hasLocked: true });
    expect(find(paths, locked, '/data/photos')).toMatchObject({ hasOrdinary: true, hasLocked: true });
  });

  it('should only let folders inside the library of an account be moved whole', () => {
    for (const path of ['/data', '/data/library', '/data/library/admin', '/data/upload/user/ab']) {
      expect(isInsideLibrary(path)).toBe(false);
    }
    expect(isInsideLibrary('/data/library/admin/trip')).toBe(true);
  });

  it('should not mistake a folder with a longer name for a subfolder', () => {
    expect(find(['/data/trip 2'], ['/data/trip'], '/data/trip')).toMatchObject({ hasOrdinary: false, hasLocked: true });
  });
});

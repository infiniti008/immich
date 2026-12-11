import {
  buildFolderTree,
  getLibraryFolder,
  isFolderPath,
  isInsideLibrary,
  matchSubfolder,
} from '#lib/utils/folder-tree.ts';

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

describe('buildFolderTree library root', () => {
  it('should stay apart from the only folder of a library', () => {
    const root = buildFolderTree(['/data/library/admin/Trip/Sea'], []);
    const library = root.traverse('/data/library/admin');

    expect(library.path).toBe('/data/library/admin');
    expect(library.children.map((child) => child.value)).toEqual(['Trip/Sea']);
  });
});

describe('getLibraryFolder', () => {
  it('should return the folder relative to the library of the account', () => {
    expect(getLibraryFolder('/data/library/admin/2019/Sea', 'admin')).toBe('2019/Sea');
    expect(getLibraryFolder('/data/library/admin/library/x', 'admin')).toBe('library/x');
    expect(getLibraryFolder('/data/library/admin', 'admin')).toBe('');
  });

  it('should leave out everything outside that library', () => {
    expect(getLibraryFolder('/data/library/family/2019', 'admin')).toBeUndefined();
    expect(getLibraryFolder('/data/library', 'admin')).toBeUndefined();
    expect(getLibraryFolder('/data/upload/admin', 'admin')).toBeUndefined();
  });
});

describe('isFolderPath', () => {
  it('should accept nested names in any language', () => {
    expect(isFolderPath('2008.12 - Новый год/Лето')).toBe(true);
  });

  it.each(['', '/a', 'a/', 'a//b', '..', '.', ' a', 'a ', 'a.', 'a:b', 'a?', String.raw`a\b`, 'CON', 'ж'.repeat(128)])(
    'should refuse %j',
    (path) => {
      expect(isFolderPath(path)).toBe(false);
    },
  );
});

describe('matchSubfolder', () => {
  const root = buildFolderTree(['/data/library/admin/Trip/Sea', '/data/library/admin/Trip/Hills'], []);
  const tree = root.traverse('/data/library/admin/Trip');

  it('should take the spelling of an existing folder', () => {
    expect(matchSubfolder(tree, 'sea')).toBe('Sea');
    expect(matchSubfolder(tree, 'SEA/new')).toBe('Sea/new');
  });

  it('should match a folder stored in decomposed form', () => {
    const stored = 'Йод'.normalize('NFD');
    const library = buildFolderTree([`/data/library/admin/${stored}`], []).traverse('/data/library/admin');

    expect(matchSubfolder(library, 'йод')).toBe(stored);
  });

  it('should keep a new name as typed', () => {
    expect(matchSubfolder(tree, 'Forest')).toBe('Forest');
  });
});

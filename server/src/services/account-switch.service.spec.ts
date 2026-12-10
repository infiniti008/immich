import { SystemMetadataKey } from 'src/enum.js';
import { AccountSwitchService } from 'src/services/account-switch.service.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

const token = (name: string) => Buffer.from(`${name} (hashed)`);
const details = { isSecure: false, clientIp: '', deviceType: 'Chrome', deviceOS: 'macOS', appVersion: null };

describe(AccountSwitchService.name, () => {
  let sut: AccountSwitchService;
  let mocks: ServiceMocks;

  const admin = UserFactory.create({ isAdmin: true });
  const parents = UserFactory.create();
  const olya = UserFactory.create();

  const auth = (user: typeof admin, sessionId: string) => ({ user, session: { id: sessionId } }) as never;
  const sessions: Record<string, unknown> = {
    'admin-token': { id: 'admin-session', user: admin },
    'olya-token': { id: 'olya-session', user: olya },
  };

  beforeEach(() => {
    ({ sut, mocks } = newTestService(AccountSwitchService));
    mocks.session.create.mockResolvedValue({} as never);
    mocks.session.delete.mockResolvedValue();
    mocks.session.update.mockResolvedValue({} as never);
    mocks.crypto.hashSha256.mockImplementation((value) => token(value as string));
    mocks.crypto.randomBytesAsText.mockReturnValue('new-token');
    mocks.session.getByToken.mockImplementation((hashed) =>
      Promise.resolve(sessions[hashed.toString().replace(' (hashed)', '')] as never),
    );
    // only "child-session" was switched from the administrator
    mocks.session.get.mockImplementation((id) =>
      Promise.resolve({ id, parentId: id === 'child-session' ? 'admin-session' : null } as never),
    );
    mocks.systemMetadata.get.mockImplementation((key) =>
      Promise.resolve(key === SystemMetadataKey.FamilyAccounts ? { userIds: [parents.id] } : null),
    );
    mocks.user.get.mockImplementation((id) =>
      Promise.resolve([admin, parents, olya].find((u) => u.id === id) as never),
    );
    mocks.user.getList.mockResolvedValue([admin, parents, olya] as never);
  });

  it('should open a family account for the signed in administrator', async () => {
    await expect(
      sut.switchTo(auth(admin, 'admin-session'), parents.id, 'admin-token', undefined, details),
    ).resolves.toEqual({ accessToken: 'new-token', returnToken: 'admin-token' });

    expect(mocks.session.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: parents.id, parentId: 'admin-session', token: token('new-token') }),
    );
    expect(mocks.session.delete).not.toHaveBeenCalled();
    // the locked folder of the administrator must ask for the PIN again after returning
    expect(mocks.session.update).toHaveBeenCalledWith('admin-session', { pinExpiresAt: null });
  });

  it('should not open an account that is not a family account', async () => {
    await expect(
      sut.switchTo(auth(admin, 'admin-session'), olya.id, 'admin-token', undefined, details),
    ).rejects.toThrow('not a family account');
    expect(mocks.session.create).not.toHaveBeenCalled();
  });

  it('should not let anyone else switch, even with the token of an administrator kept in the browser', async () => {
    await expect(
      sut.switchTo(auth(olya, 'olya-session'), parents.id, 'olya-token', 'admin-token', details),
    ).rejects.toThrow('Only an administrator');
    expect(mocks.session.create).not.toHaveBeenCalled();
  });

  it('should refuse a request authenticated without a session, such as an API key', async () => {
    await expect(sut.switchTo({ user: admin } as never, parents.id, undefined, undefined, details)).rejects.toThrow(
      'browser session',
    );
  });

  it('should return to the administrator only from a session switched from them', async () => {
    await expect(sut.switchBack(auth(parents, 'child-session'), 'admin-token')).resolves.toEqual({
      accessToken: 'admin-token',
    });
    expect(mocks.session.delete).toHaveBeenCalledWith('child-session');

    mocks.session.delete.mockClear();
    await expect(sut.switchBack(auth(olya, 'olya-session'), 'admin-token')).rejects.toThrow('sign in again');
    expect(mocks.session.delete).not.toHaveBeenCalled();
  });

  it('should offer the family accounts to the administrator and nothing to others', async () => {
    await expect(sut.getOptions(auth(admin, 'admin-session'), undefined)).resolves.toMatchObject({
      accounts: [{ id: parents.id }],
      returnTo: null,
    });
    await expect(sut.getOptions(auth(parents, 'child-session'), 'admin-token')).resolves.toMatchObject({
      accounts: [],
      returnTo: { id: admin.id },
    });
    await expect(sut.getOptions(auth(olya, 'olya-session'), 'admin-token')).resolves.toEqual({
      accounts: [],
      returnTo: null,
    });
  });

  it('should not accept an administrator or unknown account as a family account', async () => {
    await expect(sut.updateFamilyAccounts({ userIds: [admin.id] })).rejects.toThrow('administrator rights');
    expect(mocks.systemMetadata.set).not.toHaveBeenCalled();
  });
});

import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { FamilyAccountsDto, FamilyAccountsUpdateDto, SwitchOptionsDto } from 'src/dtos/account-switch.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { SystemMetadataKey } from 'src/enum.js';
import type { LoginDetails } from 'src/services/auth.service.js';
import { BaseService } from 'src/services/base.service.js';

// A switched session is meant for a sitting at the computer, not for staying signed in
const SWITCHED_SESSION_HOURS = 12;

// Lets an administrator work in the family accounts without knowing their passwords. Switching creates a session for
// the family account that is a child of the administrator's session. The way back is the administrator's own token,
// which the browser keeps aside; it is honoured only for a child of that very session.
@Injectable()
export class AccountSwitchService extends BaseService {
  async getFamilyAccounts(): Promise<FamilyAccountsDto> {
    const [users, familyIds] = await Promise.all([this.userRepository.getList(), this.getFamilyIds()]);
    return {
      accounts: users
        .filter((user) => !user.isAdmin)
        .map(({ id, name, email }) => ({ id, name, email, family: familyIds.has(id) })),
    };
  }

  async updateFamilyAccounts({ userIds }: FamilyAccountsUpdateDto): Promise<FamilyAccountsDto> {
    const users = await this.userRepository.getList();
    const allowed = new Set(users.filter((user) => !user.isAdmin).map((user) => user.id));
    if (userIds.some((id) => !allowed.has(id))) {
      throw new BadRequestException('Only existing accounts without administrator rights can be family accounts');
    }

    await this.systemMetadataRepository.set(SystemMetadataKey.FamilyAccounts, { userIds: [...new Set(userIds)] });
    return this.getFamilyAccounts();
  }

  async getOptions(auth: AuthDto, returnToken: string | undefined): Promise<SwitchOptionsDto> {
    const origin = await this.findOrigin(auth, returnToken);
    const admin = origin?.user ?? (auth.session && auth.user.isAdmin ? auth.user : undefined);
    if (!admin) {
      return { accounts: [], returnTo: null };
    }

    const { accounts } = await this.getFamilyAccounts();
    return {
      accounts: accounts
        .filter((account) => account.family && account.id !== auth.user.id)
        .map(({ id, name, email }) => ({ id, name, email })),
      returnTo: origin ? { id: admin.id, name: admin.name, email: admin.email } : null,
    };
  }

  async switchTo(
    auth: AuthDto,
    userId: string,
    accessToken: string | undefined,
    returnToken: string | undefined,
    details: LoginDetails,
  ) {
    if (!auth.session) {
      throw new ForbiddenException('Switching accounts needs a signed in browser session');
    }

    // The administrator is either the one signed in, or the one this session was switched from
    const origin = await this.findOrigin(auth, returnToken);
    let adminToken = returnToken;
    let adminSessionId = origin?.sessionId;
    if (!origin) {
      const current = auth.user.isAdmin ? await this.findSession(accessToken) : undefined;
      if (!current || current.id !== auth.session.id) {
        throw new ForbiddenException('Only an administrator can switch accounts');
      }

      adminToken = accessToken;
      adminSessionId = current.id;
    }

    const familyIds = await this.getFamilyIds();
    const user = familyIds.has(userId) ? await this.userRepository.get(userId, {}) : undefined;
    if (!user || user.isAdmin) {
      throw new ForbiddenException('This is not a family account');
    }

    // otherwise whoever takes over the computer could return to an unlocked folder without the PIN
    await this.sessionRepository.update(adminSessionId!, { pinExpiresAt: null });

    const token = this.cryptoRepository.randomBytesAsText(32);
    await this.sessionRepository.create({
      token: this.cryptoRepository.hashSha256(token),
      userId,
      parentId: adminSessionId,
      expiresAt: DateTime.now().plus({ hours: SWITCHED_SESSION_HOURS }).toJSDate(),
      deviceType: details.deviceType,
      deviceOS: details.deviceOS,
      appVersion: details.appVersion,
    });
    if (origin) {
      await this.sessionRepository.delete(auth.session.id);
    }

    this.logger.log(`Switched to the family account ${userId}`);
    return { accessToken: token, returnToken: adminToken! };
  }

  async switchBack(auth: AuthDto, returnToken: string | undefined) {
    const origin = await this.findOrigin(auth, returnToken);
    if (!origin) {
      throw new ForbiddenException('There is no account to return to, sign in again');
    }

    await this.sessionRepository.delete(auth.session!.id);
    return { accessToken: returnToken! };
  }

  private async getFamilyIds() {
    const value = await this.systemMetadataRepository.get(SystemMetadataKey.FamilyAccounts);
    return new Set(value?.userIds);
  }

  private async findSession(token: string | undefined) {
    return token ? this.sessionRepository.getByToken(this.cryptoRepository.hashSha256(token)) : undefined;
  }

  // The administrator session behind the current one, if the current one was switched from it
  private async findOrigin(auth: AuthDto, returnToken: string | undefined) {
    const parent = await this.findSession(returnToken);
    if (!auth.session || !parent?.user?.isAdmin) {
      return;
    }

    const current = await this.sessionRepository.get(auth.session.id);
    return current?.parentId === parent.id ? { sessionId: parent.id, user: parent.user } : undefined;
  }
}

import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import {
  FamilyAccountsDto,
  FamilyAccountsUpdateDto,
  SwitchAccountDto,
  SwitchOptionsDto,
} from 'src/dtos/account-switch.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { ApiTag, ImmichCookie, Permission } from 'src/enum.js';
import { Auth, Authenticated, GetLoginDetails } from 'src/middleware/auth.guard.js';
import { AccountSwitchService } from 'src/services/account-switch.service.js';
import type { LoginDetails } from 'src/services/auth.service.js';
import { respondWithCookie, respondWithoutCookie } from 'src/utils/response.js';

@ApiTags(ApiTag.Authentication)
@Controller()
export class AccountSwitchController {
  constructor(private service: AccountSwitchService) {}

  @Get('account-switch')
  @Authenticated({ permission: false })
  @Endpoint({
    summary: 'Get the accounts that can be switched to',
    description: 'Family accounts the signed in administrator can switch to, and the account to return to.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getSwitchOptions(@Req() request: Request, @Auth() auth: AuthDto): Promise<SwitchOptionsDto> {
    return this.service.getOptions(auth, request.cookies?.[ImmichCookie.SwitchReturnToken]);
  }

  @Post('account-switch')
  @Authenticated({ permission: false })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Switch to a family account',
    description: 'Continue in a family account without its password.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  async switchAccount(
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
    @Auth() auth: AuthDto,
    @Body() dto: SwitchAccountDto,
    @GetLoginDetails() details: LoginDetails,
  ): Promise<void> {
    const { accessToken, returnToken } = await this.service.switchTo(
      auth,
      dto.userId,
      request.cookies?.[ImmichCookie.AccessToken],
      request.cookies?.[ImmichCookie.SwitchReturnToken],
      details,
    );
    respondWithCookie(res, null, {
      isSecure: details.isSecure,
      values: [
        { key: ImmichCookie.AccessToken, value: accessToken },
        { key: ImmichCookie.SwitchReturnToken, value: returnToken },
      ],
    });
  }

  @Post('account-switch/return')
  @Authenticated({ permission: false })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Return from a family account',
    description: 'Return to the administrator account the current session was switched from.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  async switchBack(
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
    @Auth() auth: AuthDto,
    @GetLoginDetails() details: LoginDetails,
  ): Promise<void> {
    const { accessToken } = await this.service.switchBack(auth, request.cookies?.[ImmichCookie.SwitchReturnToken]);
    respondWithCookie(res, null, {
      isSecure: details.isSecure,
      values: [{ key: ImmichCookie.AccessToken, value: accessToken }],
    });
    respondWithoutCookie(res, null, [ImmichCookie.SwitchReturnToken]);
  }

  @Get('admin/family-accounts')
  @Authenticated({ permission: Permission.AdminUserRead, admin: true })
  @Endpoint({
    summary: 'List family accounts',
    description: 'Accounts without administrator rights, with the ones marked as family accounts.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  getFamilyAccounts(): Promise<FamilyAccountsDto> {
    return this.service.getFamilyAccounts();
  }

  @Put('admin/family-accounts')
  @Authenticated({ permission: Permission.AdminUserUpdate, admin: true })
  @Endpoint({
    summary: 'Set family accounts',
    description: 'Choose the accounts an administrator may switch to.',
    history: new HistoryBuilder().added('v3.4.2').alpha('v3.4.2'),
  })
  updateFamilyAccounts(@Body() dto: FamilyAccountsUpdateDto): Promise<FamilyAccountsDto> {
    return this.service.updateFamilyAccounts(dto);
  }
}

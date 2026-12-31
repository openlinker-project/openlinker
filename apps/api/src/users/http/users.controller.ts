/**
 * Users Controller
 *
 * Admin-only HTTP REST API endpoints for user management. All write endpoints
 * carry @Roles('admin') individually so the route-authorization-coverage invariant
 * can detect regressions per method.
 *
 * GET    /users                — list all users (optional ?status filter)
 * GET    /users/packers        — minimal active-packer roster (admin+operator+viewer, #3340/#3736)
 * POST   /users                — create an active account with a one-time password (#3456)
 * POST   /users/:id/temporary-password — re-issue a one-time password (#3456)
 * POST   /users/:id/approve    — approve a pending registration with a role
 * POST   /users/:id/reject     — reject and delete a pending registration
 * PATCH  /users/:id/role       — change a user's role
 * POST   /users/:id/deactivate — deactivate an active user
 * POST   /users/:id/reactivate — reactivate a deactivated user
 * DELETE /users/:id            — permanently delete a user
 *
 * @module apps/api/src/users/http
 */
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  CannotSelfModifyException,
  LastAdminException,
  UserAlreadyExistsException,
  UserNotFoundException,
  UserNotActiveException,
  UserNotAwaitingFirstSignInException,
  UserNotDeactivatedException,
  UserNotPendingException,
} from '@openlinker/core/users';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { userChangeForbidden, userNotFound } from './users-errors';
import { ApproveUserDto } from '../dto/approve-user.dto';
import { CreateUserDto } from '../dto/create-user.dto';
import { CreateUserResponseDto } from '../dto/create-user-response.dto';
import { ListUsersQueryDto } from '../dto/list-users-query.dto';
import { PackerListResponseDto } from '../dto/packer-list-response.dto';
import { UpdateRoleDto } from '../dto/update-role.dto';
import { UpdatePackSalesSpacesDto } from '../dto/update-pack-sales-spaces.dto';
import { PackerSalesSpacesService } from '../packer-sales-spaces.service';
import { UpdatePackStationLabelDto } from '../dto/update-pack-station-label.dto';
import { UserListResponseDto } from '../dto/user-list-response.dto';
import { IUserManagementService, USER_MANAGEMENT_SERVICE_TOKEN } from '../user-management.service.interface';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    @Inject(USER_MANAGEMENT_SERVICE_TOKEN)
    private readonly userManagement: IUserManagementService,
    private readonly packerSalesSpaces: PackerSalesSpacesService
  ) {}

  @Get()
  @Roles('admin')
  @ApiOperation({ summary: 'List all users (admin only)' })
  @ApiResponse({ status: 200, description: 'User list', type: UserListResponseDto })
  async listUsers(@Query() query: ListUsersQueryDto): Promise<UserListResponseDto> {
    const result = await this.userManagement.listUsers({
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    return UserListResponseDto.fromDomain(result);
  }

  @Post()
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Create an active account with a one-time password (admin only). The account ' +
      'must set a new password at first sign-in.',
  })
  @ApiResponse({ status: 201, description: 'User created', type: CreateUserResponseDto })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Caller is not an admin' })
  @ApiResponse({ status: 409, description: 'Username or email already in use (field named)' })
  async createUser(@Body() dto: CreateUserDto): Promise<CreateUserResponseDto> {
    try {
      const created = await this.userManagement.createUser({
        displayName: dto.displayName,
        username: dto.username,
        email: dto.email ?? null,
        role: dto.role,
      });
      const response = new CreateUserResponseDto();
      response.id = created.id;
      response.temporaryPassword = created.temporaryPassword;
      return response;
    } catch (error) {
      if (error instanceof UserAlreadyExistsException) {
        // Naming the field is safe HERE (admin-only; an admin already sees
        // every account) and is what the form needs to point at the right input.
        // The public registration route keeps its generic message.
        const field = error.field ?? 'username';
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'USER_IDENTIFIER_TAKEN',
          `That ${field} is already in use.`,
          { field },
          { field }
        );
      }
      throw error;
    }
  }

  @Get('packers')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'List active packers for work assignment (admin/operator/viewer)',
    description:
      'Minimal roster used by the Assign Packing Work screen (#3340) — id + ' +
      'username only, unlike GET /users which is admin-only and carries the ' +
      'full user-management projection. ' +
      'Deliberately narrowed to role=packer only, even though the bench routes ' +
      '(@Roles(admin, operator, packer)) and the claim predicate accept any user ' +
      'id — an operator/admin packing a shift is not offered as an assignment ' +
      'target here. Capped at 500 rows (pageSize) with no total reported back; ' +
      'past that cap the board silently renders a partial roster. ' +
      'Disclosure (#3736): a viewer holds no users:read, so this is the one place ' +
      'they can enumerate accounts - every active packer\'s id and username, ' +
      'nothing else (no email, status or last-active). Accepted because the read-only ' +
      'Fulfilment board resolves `assignedToUserId` to a name through it (raw ids ' +
      'would make the board unreadable) and the projection is minimal and scoped to ' +
      'role=packer; on a public demo instance the roster is effectively public.',
  })
  @ApiResponse({ status: 200, description: 'Packer roster', type: PackerListResponseDto })
  async listPackers(): Promise<PackerListResponseDto> {
    const result = await this.userManagement.listUsers({
      status: 'active',
      role: 'packer',
      pageSize: 500,
    });
    return PackerListResponseDto.fromDomain(result.users);
  }

  @Post(':id/temporary-password')
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Re-issue the one-time password of an account that has not set its own yet (admin only)',
  })
  @ApiResponse({ status: 201, description: 'New one-time password', type: CreateUserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'The account has already set its own password' })
  async reissueTemporaryPassword(@Param('id') id: string): Promise<CreateUserResponseDto> {
    try {
      const issued = await this.userManagement.reissueTemporaryPassword(id);
      const response = new CreateUserResponseDto();
      response.id = issued.id;
      response.temporaryPassword = issued.temporaryPassword;
      return response;
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof UserNotAwaitingFirstSignInException) {
        // Machine-readable, like the create route's { field, message }: the
        // wizard tells this conflict apart by `code`, never by prose.
        throw new ConflictException({
          code: 'ALREADY_SET_OWN_PASSWORD',
          message: error.message,
        });
      }
      throw error;
    }
  }

  @Post(':id/approve')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Approve a pending registration and assign a role (admin only)' })
  @ApiResponse({ status: 204, description: 'User approved' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'User is not in pending status' })
  async approveUser(@Param('id') id: string, @Body() dto: ApproveUserDto): Promise<void> {
    try {
      await this.userManagement.approveUser(id, dto.role);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof UserNotPendingException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'USER_NOT_PENDING', error.message, { userId: id });
      }
      throw error;
    }
  }

  @Post(':id/reject')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reject and delete a pending registration (admin only)' })
  @ApiResponse({ status: 204, description: 'Pending user rejected and removed' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'User is not in pending status' })
  async rejectUser(@Param('id') id: string): Promise<void> {
    try {
      await this.userManagement.rejectUser(id);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof UserNotPendingException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'USER_NOT_PENDING', error.message, { userId: id });
      }
      throw error;
    }
  }

  @Patch(':id/role')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Change a user's role (admin only)" })
  @ApiResponse({ status: 204, description: 'Role updated' })
  @ApiResponse({ status: 403, description: 'Cannot modify own account or last admin' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() actor: AuthenticatedUser
  ): Promise<void> {
    try {
      await this.userManagement.updateRole(id, dto.role, actor.id);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof CannotSelfModifyException || error instanceof LastAdminException) {
        throw userChangeForbidden(error);
      }
      throw error;
    }
  }

  @Patch(':id/pack-station-label')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Set or clear a packer's bench/printer label (admin only)",
    description:
      'Operator CONFIGURATION, not identity (#3424): the label authenticates ' +
      'nothing - ADR-071 refuses a station principal - and is displayed ' +
      "exactly like a connection's operator-authored name. Send null to " +
      'clear; a blank string is stored as null, so "no label" has one ' +
      'spelling in the column.',
  })
  @ApiResponse({ status: 204, description: 'Label updated' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async updatePackStationLabel(
    @Param('id') id: string,
    @Body() dto: UpdatePackStationLabelDto
  ): Promise<void> {
    // No `@CurrentUser` and no self-modify guard, unlike the role and status
    // writes above: a label is not a privilege, so there is no escalation for
    // an admin editing their own, and the last-admin rule protects access
    // rather than furniture.
    try {
      await this.userManagement.setPackStationLabel(id, dto.packStationLabel);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      throw error;
    }
  }

  @Patch(':id/pack-sales-spaces')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Choose the sales spaces a packer may pack for (admin only)',
    description:
      'Applied only while the user is a packer. Parcels of the other sales spaces that were ' +
      'assigned to them and not started go back to the free ones; a started one can be finished.',
  })
  @ApiResponse({ status: 204, description: 'Sales spaces updated' })
  @ApiResponse({ status: 404, description: 'User or sales space not found' })
  async updatePackSalesSpaces(
    @Param('id') id: string,
    @Body() dto: UpdatePackSalesSpacesDto
  ): Promise<void> {
    try {
      await this.packerSalesSpaces.set(id, dto.salesSpaceIds);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      throw error;
    }
  }

  @Post(':id/deactivate')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Deactivate a user — they can no longer log in (admin only)' })
  @ApiResponse({ status: 204, description: 'User deactivated' })
  @ApiResponse({ status: 403, description: 'Cannot deactivate own account or last admin' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'User is not active' })
  async deactivateUser(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser
  ): Promise<void> {
    try {
      await this.userManagement.deactivateUser(id, actor.id);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof CannotSelfModifyException || error instanceof LastAdminException) {
        throw userChangeForbidden(error);
      }
      if (error instanceof UserNotActiveException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'USER_NOT_ACTIVE', error.message, { userId: id });
      }
      throw error;
    }
  }

  @Post(':id/reactivate')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reactivate a deactivated user (admin only)' })
  @ApiResponse({ status: 204, description: 'User reactivated' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'User is not deactivated' })
  async reactivateUser(@Param('id') id: string): Promise<void> {
    try {
      await this.userManagement.reactivateUser(id);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof UserNotDeactivatedException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'USER_NOT_DEACTIVATED', error.message, {
          userId: id,
        });
      }
      throw error;
    }
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Permanently delete a user (admin only)' })
  @ApiResponse({ status: 204, description: 'User deleted' })
  @ApiResponse({ status: 403, description: 'Cannot delete own account or last admin' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async deleteUser(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser
  ): Promise<void> {
    try {
      await this.userManagement.deleteUser(id, actor.id);
    } catch (error) {
      if (error instanceof UserNotFoundException) {
        throw userNotFound(id, error.message);
      }
      if (error instanceof CannotSelfModifyException || error instanceof LastAdminException) {
        throw userChangeForbidden(error);
      }
      throw error;
    }
  }
}

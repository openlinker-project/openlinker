/**
 * User Repository
 *
 * Implements UserRepositoryPort using TypeORM. Handles all mapping between
 * UserOrmEntity (infrastructure) and User (domain). Domain types never
 * leak out of this class.
 *
 * @module libs/core/src/users/infrastructure/persistence/repositories
 * @implements {UserRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, QueryFailedError, Repository } from 'typeorm';
import { User } from '../../../domain/entities/user.entity';
import { UserAlreadyExistsException } from '../../../domain/exceptions/user-already-exists.exception';
import type { UserRepositoryPort } from '../../../domain/ports/user-repository.port';
import type { UserRole } from '../../../domain/types/role.types';
import { UserRoleValues } from '../../../domain/types/role.types';
import type { UserStatus } from '../../../domain/types/user-status.types';
import { UserStatusValues } from '../../../domain/types/user-status.types';
import { UserOrmEntity } from '../entities/user.orm-entity';

@Injectable()
export class UserRepository implements UserRepositoryPort {
  constructor(
    @InjectRepository(UserOrmEntity)
    private readonly ormRepository: Repository<UserOrmEntity>
  ) {}

  async findByUsername(username: string): Promise<User | null> {
    const entity = await this.ormRepository.findOne({ where: { username } });
    return entity ? this.toDomain(entity) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const entity = await this.ormRepository.findOne({
      where: { email: email.trim().toLowerCase() },
    });
    return entity ? this.toDomain(entity) : null;
  }

  async findById(id: string): Promise<User | null> {
    const entity = await this.ormRepository.findOne({ where: { id } });
    return entity ? this.toDomain(entity) : null;
  }

  async findAll(opts?: {
    status?: UserStatus;
    role?: UserRole;
    page?: number;
    pageSize?: number;
  }): Promise<{ users: User[]; total: number }> {
    const page = opts?.page ?? 0;
    const pageSize = opts?.pageSize ?? 25;
    const where: { status?: UserStatus; role?: UserRole } = {};
    if (opts?.status) where.status = opts.status;
    if (opts?.role) where.role = opts.role;

    const [entities, total] = await this.ormRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: page * pageSize,
      take: pageSize,
    });

    return { users: entities.map((e) => this.toDomain(e)), total };
  }

  async updatePasswordHash(
    userId: string,
    passwordHash: string,
    opts?: { readonly mustChangePassword?: 'clear' | 'force' }
  ): Promise<void> {
    // One UPDATE either way: the flag change rides with the hash (#3456).
    const flag =
      opts?.mustChangePassword === 'clear'
        ? { mustChangePassword: false }
        : opts?.mustChangePassword === 'force'
          ? { mustChangePassword: true }
          : {};
    await this.ormRepository.update({ id: userId }, { passwordHash, ...flag });
  }

  async updateStatus(userId: string, status: UserStatus): Promise<void> {
    await this.ormRepository.update({ id: userId }, { status });
  }

  async updateRole(userId: string, role: UserRole): Promise<void> {
    await this.ormRepository.update({ id: userId }, { role });
  }

  async updateAnalyticsConsent(userId: string, analyticsConsent: boolean): Promise<void> {
    await this.ormRepository.update({ id: userId }, { analyticsConsent });
  }

  async updatePackStationLabel(userId: string, packStationLabel: string | null): Promise<void> {
    await this.ormRepository.update({ id: userId }, { packStationLabel });
  }

  async updatePackSalesSpaces(
    userId: string,
    salesSpaceIds: readonly string[] | null
  ): Promise<void> {
    await this.ormRepository.update(
      { id: userId },
      { packSalesSpaceIds: salesSpaceIds === null ? null : [...salesSpaceIds] }
    );
  }

  async touchLastActive(userId: string): Promise<void> {
    // `NOW()` rather than `new Date()`: see the port's own note. A raw
    // fragment because TypeORM's typed `update` takes values, not expressions.
    await this.ormRepository
      .createQueryBuilder()
      .update()
      .set({ lastActiveAt: () => 'NOW()' })
      .where('"id" = :id', { id: userId })
      .execute();
  }

  async approveUser(userId: string, role: UserRole): Promise<void> {
    await this.ormRepository.update({ id: userId }, { role, status: 'active' });
  }

  async deleteById(userId: string): Promise<void> {
    await this.ormRepository.delete({ id: userId });
  }

  async findStaleViewerAccounts(olderThan: Date, statuses: UserStatus[]): Promise<User[]> {
    const entities = await this.ormRepository.find({
      where: { role: 'viewer', status: In(statuses), createdAt: LessThan(olderThan) },
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async save(
    user: Pick<User, 'username' | 'email' | 'passwordHash' | 'role' | 'status'> &
      Partial<Pick<User, 'analyticsConsent' | 'displayName' | 'mustChangePassword'>>
  ): Promise<User> {
    const normalizedEmail = this.normalizeEmail(user.email);
    const entity = this.ormRepository.create({
      username: user.username,
      email: normalizedEmail,
      passwordHash: user.passwordHash,
      role: user.role,
      status: user.status,
      analyticsConsent: user.analyticsConsent ?? false,
      displayName: user.displayName ?? null,
      mustChangePassword: user.mustChangePassword ?? false,
    });
    try {
      const saved = await this.ormRepository.save(entity);
      return this.toDomain(saved);
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const pgErr = error as QueryFailedError & { code?: string; detail?: string; constraint?: string };
        if (pgErr.code === '23505') {
          const detail = pgErr.detail ?? '';
          // Constraint name first (stable); `detail` is localised, human-readable
          // text, so it is only the fallback for a schema built without our names.
          const named =
            pgErr.constraint === 'UQ_users_email'
              ? 'email'
              : pgErr.constraint === 'UQ_users_username'
                ? 'username'
                : null;
          const isEmail = named ? named === 'email' : detail.includes('(email)');
          const identifier = isEmail ? (normalizedEmail ?? 'email') : user.username;
          throw new UserAlreadyExistsException(identifier, isEmail ? 'email' : 'username');
        }
      }
      throw error;
    }
  }

  async deactivateAdminAtomically(userId: string): Promise<{ updated: boolean }> {
    const result = await this.ormRepository.query(
      `UPDATE users
         SET status = 'deactivated'
       WHERE id = $1
         AND (SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active') > 1`,
      [userId],
    ) as [unknown, number];
    return { updated: result[1] > 0 };
  }

  async updateAdminRoleAtomically(userId: string, role: UserRole): Promise<{ updated: boolean }> {
    const result = await this.ormRepository.query(
      `UPDATE users
         SET role = $2
       WHERE id = $1
         AND (SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active') > 1`,
      [userId, role],
    ) as [unknown, number];
    return { updated: result[1] > 0 };
  }

  async deleteAdminAtomically(userId: string): Promise<{ deleted: boolean }> {
    const result = await this.ormRepository.query(
      `DELETE FROM users
       WHERE id = $1
         AND (SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active') > 1`,
      [userId],
    ) as [unknown, number];
    return { deleted: result[1] > 0 };
  }

  /**
   * Trims and lowercases an email so `foo@example.com` and `Foo@Example.com`
   * collide against the same `UQ_users_email` constraint row (#1625).
   */
  private normalizeEmail(email: string | null): string | null {
    return email ? email.trim().toLowerCase() : null;
  }

  private toDomain(entity: UserOrmEntity): User {
    const role = UserRoleValues.includes(entity.role as UserRole)
      ? (entity.role as UserRole)
      : 'viewer';

    const status = UserStatusValues.includes(entity.status as UserStatus)
      ? (entity.status as UserStatus)
      : 'active';

    return new User(
      entity.id,
      entity.username,
      entity.email,
      entity.passwordHash,
      role,
      status,
      entity.createdAt,
      entity.updatedAt,
      entity.analyticsConsent ?? false,
      entity.packStationLabel ?? null,
      entity.lastActiveAt ?? null,
      entity.displayName ?? null,
      entity.mustChangePassword ?? false,
      entity.packSalesSpaceIds ?? null
    );
  }
}

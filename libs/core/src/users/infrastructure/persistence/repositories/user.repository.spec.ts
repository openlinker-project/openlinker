/**
 * User Repository — Unit Tests
 *
 * Verifies email normalization (#1625), the Postgres unique-violation →
 * domain-exception conversion path in UserRepository.save, and the
 * self-service analytics-consent update (#1882).
 *
 * @module libs/core/src/users/infrastructure/persistence/repositories
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { QueryFailedError } from 'typeorm';

import { UserAlreadyExistsException } from '../../../domain/exceptions/user-already-exists.exception';
import { UserOrmEntity } from '../entities/user.orm-entity';
import { UserRepository } from './user.repository';

describe('UserRepository', () => {
  let repository: UserRepository;
  let ormRepository: jest.Mocked<Repository<UserOrmEntity>>;

  const now = new Date('2026-07-15T10:00:00Z');

  const buildOrm = (overrides: Partial<UserOrmEntity> = {}): UserOrmEntity => ({
    id: 'user-uuid',
    username: 'alice',
    email: 'alice@example.com',
    passwordHash: 'hash',
    role: 'viewer',
    status: 'pending',
    analyticsConsent: true,
    packStationLabel: null,
    packSalesSpaceIds: null,
    lastActiveAt: null,
    displayName: null,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  beforeEach(async () => {
    const mockOrmRepo = {
      findOne: jest.fn(),
      create: jest.fn((entityLike: Partial<UserOrmEntity>) => entityLike as UserOrmEntity),
      save: jest.fn(),
      update: jest.fn(),
    } as unknown as jest.Mocked<Repository<UserOrmEntity>>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserRepository,
        {
          provide: getRepositoryToken(UserOrmEntity),
          useValue: mockOrmRepo,
        },
      ],
    }).compile();

    repository = module.get<UserRepository>(UserRepository);
    ormRepository = module.get(getRepositoryToken(UserOrmEntity));
  });

  describe('findByEmail', () => {
    it('should normalize a mixed-case email before querying', async () => {
      ormRepository.findOne.mockResolvedValue(buildOrm());

      await repository.findByEmail('Alice@Example.com');

      expect(ormRepository.findOne).toHaveBeenCalledWith({
        where: { email: 'alice@example.com' },
      });
    });

    it('should trim surrounding whitespace before querying', async () => {
      ormRepository.findOne.mockResolvedValue(null);

      await repository.findByEmail('  alice@example.com  ');

      expect(ormRepository.findOne).toHaveBeenCalledWith({
        where: { email: 'alice@example.com' },
      });
    });
  });

  describe('save', () => {
    it('should persist the email lowercased and trimmed', async () => {
      ormRepository.save.mockResolvedValue(buildOrm({ email: 'alice@example.com' }));

      await repository.save({
        username: 'alice',
        email: 'Alice@Example.com',
        passwordHash: 'hash',
        role: 'viewer',
        status: 'pending',
      });

      expect(ormRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'alice@example.com' })
      );
    });

    it('should default analyticsConsent to false when omitted and persist an explicit true (#1743)', async () => {
      ormRepository.save.mockResolvedValue(buildOrm({}));

      await repository.save({
        username: 'alice',
        email: 'alice@example.com',
        passwordHash: 'hash',
        role: 'viewer',
        status: 'pending',
      });
      expect(ormRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ analyticsConsent: false }),
      );

      await repository.save({
        username: 'bob',
        email: 'bob@example.com',
        passwordHash: 'hash',
        role: 'viewer',
        status: 'pending',
        analyticsConsent: true,
      });
      expect(ormRepository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ analyticsConsent: true }),
      );
    });

    it('should pass through a null email unchanged', async () => {
      ormRepository.save.mockResolvedValue(buildOrm({ email: null }));

      await repository.save({
        username: 'alice',
        email: null,
        passwordHash: 'hash',
        role: 'viewer',
        status: 'pending',
      });

      expect(ormRepository.create).toHaveBeenCalledWith(expect.objectContaining({ email: null }));
    });

    it('should convert a Postgres unique-violation on the normalized email into UserAlreadyExistsException', async () => {
      // Simulates the pre-check-race window: two concurrent registrations for
      // case-variant emails both pass RegistrationService's findByEmail
      // pre-check, and the second save() call hits the DB constraint.
      const error = new QueryFailedError('duplicate key value violates unique constraint', [], '');
      (error as QueryFailedError & { code?: string; detail?: string }).code = '23505';
      (error as QueryFailedError & { code?: string; detail?: string }).detail =
        'Key (email)=(alice@example.com) already exists.';
      ormRepository.save.mockRejectedValue(error);

      await expect(
        repository.save({
          username: 'alice2',
          email: 'ALICE@EXAMPLE.COM',
          passwordHash: 'hash',
          role: 'viewer',
          status: 'pending',
        })
      ).rejects.toThrow(UserAlreadyExistsException);
    });

    // #3456 — the admin create path names the colliding field in its 409.
    it.each([
      ['email', 'Key (email)=(alice@example.com) already exists.'],
      ['username', 'Key (username)=(alice) already exists.'],
    ] as const)('should report which field collided (%s)', async (field, detail) => {
      const error = new QueryFailedError('duplicate key value violates unique constraint', [], '');
      (error as QueryFailedError & { code?: string; detail?: string }).code = '23505';
      (error as QueryFailedError & { code?: string; detail?: string }).detail = detail;
      ormRepository.save.mockRejectedValue(error);

      await expect(
        repository.save({
          username: 'alice',
          email: 'alice@example.com',
          passwordHash: 'hash',
          role: 'packer',
          status: 'active',
        })
      ).rejects.toMatchObject({ field });
    });

    it('should prefer the constraint name over the detail text when naming the field', async () => {
      const error = new QueryFailedError('duplicate key value violates unique constraint', [], '');
      Object.assign(error, {
        code: '23505',
        constraint: 'UQ_users_email',
        detail: 'Schlüssel (username)=(alice) existiert bereits.',
      });
      ormRepository.save.mockRejectedValue(error);

      await expect(
        repository.save({
          username: 'alice',
          email: 'alice@example.com',
          passwordHash: 'hash',
          role: 'packer',
          status: 'active',
        })
      ).rejects.toMatchObject({ field: 'email' });
    });

    it('should persist the display name and the forced-change flag when given (#3456)', async () => {
      ormRepository.save.mockResolvedValue(
        buildOrm({ displayName: 'Anna Kowalska', mustChangePassword: true })
      );

      const saved = await repository.save({
        username: 'anna',
        email: null,
        passwordHash: 'hash',
        role: 'packer',
        status: 'active',
        displayName: 'Anna Kowalska',
        mustChangePassword: true,
      });

      expect(ormRepository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ displayName: 'Anna Kowalska', mustChangePassword: true })
      );
      expect(saved.displayName).toBe('Anna Kowalska');
      expect(saved.mustChangePassword).toBe(true);
    });

    it('should default the display name to null and the flag to false when omitted (#3456)', async () => {
      ormRepository.save.mockResolvedValue(buildOrm());

      await repository.save({
        username: 'alice',
        email: 'alice@example.com',
        passwordHash: 'hash',
        role: 'viewer',
        status: 'pending',
      });

      expect(ormRepository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ displayName: null, mustChangePassword: false })
      );
    });

    it('should re-throw a QueryFailedError that is not a unique-violation', async () => {
      const error = new QueryFailedError('connection terminated', [], '');
      (error as QueryFailedError & { code?: string }).code = '57P01';
      ormRepository.save.mockRejectedValue(error);

      await expect(
        repository.save({
          username: 'alice',
          email: 'alice@example.com',
          passwordHash: 'hash',
          role: 'viewer',
          status: 'pending',
        })
      ).rejects.toBe(error);
    });
  });

  describe('updatePasswordHash (#3456)', () => {
    it('should write only the hash when no option is given', async () => {
      await repository.updatePasswordHash('user-uuid', 'new-hash');

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'user-uuid' },
        { passwordHash: 'new-hash' }
      );
    });

    // One statement: a crash cannot leave a changed password still flagged.
    it('should clear the forced-change flag in the same update when asked', async () => {
      await repository.updatePasswordHash('user-uuid', 'new-hash', {
        mustChangePassword: 'clear',
      });

      expect(ormRepository.update).toHaveBeenCalledTimes(1);
      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'user-uuid' },
        { passwordHash: 'new-hash', mustChangePassword: false }
      );
    });
  });

  describe('updateAnalyticsConsent (#1882)', () => {
    it('should update only the analytics_consent column for the given user', async () => {
      await repository.updateAnalyticsConsent('user-uuid', true);

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'user-uuid' },
        { analyticsConsent: true }
      );
    });

    it('should persist a withdrawal (false) rather than skipping the falsy value', async () => {
      await repository.updateAnalyticsConsent('user-uuid', false);

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'user-uuid' },
        { analyticsConsent: false }
      );
    });
  });
});

import type { ILoginPageSettingsService } from '@openlinker/core/login-page-settings';
/**
 * RegistrationService Unit Tests
 *
 * @module apps/api/src/auth
 */
import type { ConfigService } from '@nestjs/config';
import { InMemoryCacheAdapter } from '@openlinker/shared/cache/testing';
import { RegistrationService } from './registration.service';
import type { IDemoModeService } from './demo-mode.service.interface';
import type { IEmailConfirmationService } from './email-confirmation.service.interface';
import {
  AnalyticsConsentRequiredException,
  RegistrationDisabledException,
  RegistrationRateLimitedException,
  UserAlreadyExistsException,
  User,
  type UserRepositoryPort,
  type UserStatus,
} from '@openlinker/core/users';

const makeUser = (username: string, status: UserStatus = 'pending'): User =>
  new User(
    'id',
    username,
    `${username}@test.com`,
    'hash',
    'viewer',
    status,
    new Date(),
    new Date()
  );

const makeEmailConfirmationService = (): jest.Mocked<IEmailConfirmationService> => ({
  sendConfirmation: jest.fn(),
  confirmEmail: jest.fn(),
  resendConfirmation: jest.fn(),
});

// #4028 - RegistrationService reads the switch through the login-page settings; in these
// specs the switch is simply the config's OL_REGISTRATION_ENABLED, as on an untouched install.
const registrationSettings = (config: ConfigService): ILoginPageSettingsService =>
  ({
    isRegistrationEnabled: () =>
      Promise.resolve(
        (config.get<string>('OL_REGISTRATION_ENABLED', 'false') ?? 'false').trim().toLowerCase() ===
          'true'
      ),
  }) as unknown as ILoginPageSettingsService;

const makeConfig = (overrides: Record<string, string> = {}): ConfigService =>
  ({
    get: jest.fn((key: string, defaultValue?: string) => overrides[key] ?? defaultValue),
  }) as unknown as ConfigService;

const makeDemoService = (enabled: boolean): IDemoModeService => ({
  isDemoModeEnabled: () => enabled,
});

const makeRepo = (): jest.Mocked<UserRepositoryPort> => ({
  findByUsername: jest.fn(),
  findByEmail: jest.fn(),
  findById: jest.fn(),
  findAll: jest.fn(),
  save: jest.fn(),
  updatePasswordHash: jest.fn(),
  updateStatus: jest.fn(),
  updateRole: jest.fn(),
  approveUser: jest.fn(),
  deleteById: jest.fn(),
  deactivateAdminAtomically: jest.fn(),
  updateAdminRoleAtomically: jest.fn(),
  updateAnalyticsConsent: jest.fn(),
  deleteAdminAtomically: jest.fn(),
  findStaleViewerAccounts: jest.fn(),
  updatePackStationLabel: jest.fn(),
  touchLastActive: jest.fn(),
  updatePackSalesSpaces: jest.fn(),
});

describe('RegistrationService', () => {
  it('should throw RegistrationDisabledException when registration is disabled', async () => {
    const repo = makeRepo();
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'false' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'false' }))
    );

    await expect(service.register('alice', 'alice@test.com', 'pass123')).rejects.toThrow(
      RegistrationDisabledException
    );
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should throw UserAlreadyExistsException when username is taken', async () => {
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(makeUser('alice'));
    repo.findByEmail.mockResolvedValue(null);
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await expect(service.register('alice', 'newemail@test.com', 'pass123')).rejects.toThrow(
      UserAlreadyExistsException
    );
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should throw UserAlreadyExistsException when email is taken', async () => {
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(null);
    repo.findByEmail.mockResolvedValue(makeUser('bob'));
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await expect(service.register('alice', 'bob@test.com', 'pass123')).rejects.toThrow(
      UserAlreadyExistsException
    );
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should throw a byte-identical, non-identifying message for a username collision and an email collision (#3156)', async () => {
    // A registration endpoint that echoes back which specific username or
    // email collided is a user-enumeration oracle — both branches must throw
    // the exact same generic message, naming neither the field nor the
    // submitted value.
    const usernameCollisionRepo = makeRepo();
    usernameCollisionRepo.findByUsername.mockResolvedValue(makeUser('alice'));
    usernameCollisionRepo.findByEmail.mockResolvedValue(null);
    const usernameCollisionService = new RegistrationService(
      usernameCollisionRepo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    const emailCollisionRepo = makeRepo();
    emailCollisionRepo.findByUsername.mockResolvedValue(null);
    emailCollisionRepo.findByEmail.mockResolvedValue(makeUser('bob'));
    const emailCollisionService = new RegistrationService(
      emailCollisionRepo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    let usernameCollisionError: unknown;
    try {
      await usernameCollisionService.register('alice', 'guessed@test.com', 'pass123');
    } catch (error) {
      usernameCollisionError = error;
    }

    let emailCollisionError: unknown;
    try {
      await emailCollisionService.register('unique-username', 'bob@test.com', 'pass123');
    } catch (error) {
      emailCollisionError = error;
    }

    expect(usernameCollisionError).toBeInstanceOf(UserAlreadyExistsException);
    expect(emailCollisionError).toBeInstanceOf(UserAlreadyExistsException);
    expect((usernameCollisionError as Error).message).toBe((emailCollisionError as Error).message);
    expect((usernameCollisionError as Error).message).not.toContain('alice');
    expect((usernameCollisionError as Error).message).not.toContain('guessed@test.com');
    expect((emailCollisionError as Error).message).not.toContain('bob@test.com');
    expect((emailCollisionError as Error).message).not.toContain('unique-username');
  });

  it('should throw UserAlreadyExistsException for a case-variant duplicate email (#1625)', async () => {
    // Mirrors what the real UserRepository.findByEmail does — it normalizes
    // the lookup internally, so a caller passing a mixed-case email still
    // resolves the existing lowercase-stored user.
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(null);
    repo.findByEmail.mockResolvedValue(makeUser('foo'));
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await expect(service.register('user2', 'FOO@EXAMPLE.COM', 'pass123')).rejects.toThrow(
      UserAlreadyExistsException
    );
    expect(repo.findByEmail).toHaveBeenCalledWith('FOO@EXAMPLE.COM');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should save user in pending status with viewer role when demo mode is off', async () => {
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(null);
    repo.findByEmail.mockResolvedValue(null);
    repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      makeEmailConfirmationService(),
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await service.register('alice', 'alice@test.com', 'pass123');

    expect(repo.save).toHaveBeenCalledTimes(1);
    const saved = repo.save.mock.calls[0][0];
    expect(saved.username).toBe('alice');
    expect(saved.email).toBe('alice@test.com');
    expect(saved.role).toBe('viewer');
    expect(saved.status).toBe('pending');
    expect(saved.passwordHash).not.toBe('pass123');
  });

  it('should save user in pending_confirmation status and send a confirmation email when demo mode is on (#1624)', async () => {
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(null);
    repo.findByEmail.mockResolvedValue(null);
    const savedUser = makeUser('demo_user', 'pending_confirmation');
    repo.save.mockResolvedValue(savedUser);
    const emailConfirmationService = makeEmailConfirmationService();
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(true),
      new InMemoryCacheAdapter(),
      emailConfirmationService,
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await service.register('demo_user', 'demo@test.com', 'pass123', '1.2.3.4', true);

    expect(repo.save).toHaveBeenCalledTimes(1);
    const saved = repo.save.mock.calls[0][0];
    expect(saved.status).toBe('pending_confirmation');
    expect(saved.role).toBe('viewer');
    expect(emailConfirmationService.sendConfirmation).toHaveBeenCalledWith(savedUser);
  });

  it('should not send a confirmation email when demo mode is off', async () => {
    const repo = makeRepo();
    repo.findByUsername.mockResolvedValue(null);
    repo.findByEmail.mockResolvedValue(null);
    repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
    const emailConfirmationService = makeEmailConfirmationService();
    const service = new RegistrationService(
      repo,
      makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
      makeDemoService(false),
      new InMemoryCacheAdapter(),
      emailConfirmationService,
      registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
    );

    await service.register('alice', 'alice@test.com', 'pass123');

    expect(emailConfirmationService.sendConfirmation).not.toHaveBeenCalled();
  });

  describe('analytics consent (#1743)', () => {
    const makeActiveService = (): {
      repo: jest.Mocked<UserRepositoryPort>;
      service: RegistrationService;
    } => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
        makeDemoService(true),
        new InMemoryCacheAdapter(),
        makeEmailConfirmationService(),
        registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
      );
      return { repo, service };
    };

    it('should reject a demo registration that omits consent (#1938)', async () => {
      const { repo, service } = makeActiveService();

      await expect(service.register('alice', 'alice@test.com', 'pass123')).rejects.toThrow(
        AnalyticsConsentRequiredException
      );
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('should reject a demo registration that declines consent (#1938)', async () => {
      // The browser blocks this too, but a direct POST must not be able to
      // create an unrecorded demo account.
      const { repo, service } = makeActiveService();

      await expect(
        service.register('alice', 'alice@test.com', 'pass123', '1.2.3.4', false)
      ).rejects.toThrow(AnalyticsConsentRequiredException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('should still default analyticsConsent to false outside demo mode (#1938)', async () => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true' }),
        makeDemoService(false),
        new InMemoryCacheAdapter(),
        makeEmailConfirmationService(),
        registrationSettings(makeConfig({ OL_REGISTRATION_ENABLED: 'true' }))
      );

      await service.register('alice', 'alice@test.com', 'pass123');

      expect(repo.save.mock.calls[0][0].analyticsConsent).toBe(false);
    });

    it('should persist analyticsConsent=true when explicitly granted', async () => {
      const { repo, service } = makeActiveService();

      await service.register('alice', 'alice@test.com', 'pass123', '1.2.3.4', true);

      expect(repo.save.mock.calls[0][0].analyticsConsent).toBe(true);
    });
  });

  describe('rate limiting (#1469)', () => {
    it('should throw RegistrationRateLimitedException after the configured limit is reached', async () => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const cache = new InMemoryCacheAdapter();
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '2' }),
        makeDemoService(true),
        cache,
        makeEmailConfirmationService(),
        registrationSettings(
          makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '2' })
        )
      );

      await service.register('user1', 'user1@test.com', 'pass123', '1.2.3.4', true);
      await service.register('user2', 'user2@test.com', 'pass123', '1.2.3.4', true);

      await expect(
        service.register('user3', 'user3@test.com', 'pass123', '1.2.3.4', true)
      ).rejects.toThrow(RegistrationRateLimitedException);
      expect(repo.save).toHaveBeenCalledTimes(2);
    });

    it('should track separate IPs independently', async () => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const cache = new InMemoryCacheAdapter();
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' }),
        makeDemoService(true),
        cache,
        makeEmailConfirmationService(),
        registrationSettings(
          makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' })
        )
      );

      await service.register('user1', 'user1@test.com', 'pass123', '1.1.1.1', true);
      await service.register('user2', 'user2@test.com', 'pass123', '2.2.2.2', true);

      expect(repo.save).toHaveBeenCalledTimes(2);
    });

    it('should not rate-limit when demo mode is off, even with a clientIp', async () => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const cache = new InMemoryCacheAdapter();
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' }),
        makeDemoService(false),
        cache,
        makeEmailConfirmationService(),
        registrationSettings(
          makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' })
        )
      );

      await service.register('user1', 'user1@test.com', 'pass123', '1.2.3.4', true);
      await service.register('user2', 'user2@test.com', 'pass123', '1.2.3.4', true);

      expect(repo.save).toHaveBeenCalledTimes(2);
    });

    it('should not rate-limit when no clientIp is provided', async () => {
      const repo = makeRepo();
      repo.findByUsername.mockResolvedValue(null);
      repo.findByEmail.mockResolvedValue(null);
      repo.save.mockImplementation((u) => Promise.resolve(makeUser(u.username)));
      const cache = new InMemoryCacheAdapter();
      const service = new RegistrationService(
        repo,
        makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' }),
        makeDemoService(true),
        cache,
        makeEmailConfirmationService(),
        registrationSettings(
          makeConfig({ OL_REGISTRATION_ENABLED: 'true', OL_DEMO_REGISTRATION_RATE_LIMIT: '1' })
        )
      );

      await service.register('user1', 'user1@test.com', 'pass123', undefined, true);
      await service.register('user2', 'user2@test.com', 'pass123', undefined, true);

      expect(repo.save).toHaveBeenCalledTimes(2);
    });
  });
});

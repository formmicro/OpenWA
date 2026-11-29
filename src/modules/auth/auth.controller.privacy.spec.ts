import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { AuthController } from './auth.controller';
import type { ApiKey } from './entities/api-key.entity';
import type { AuthService } from './auth.service';
import type { AuditService } from '../audit/audit.service';
import type { CreateApiKeyDto, UpdateApiKeyDto } from './dto';

// Privacy plan, Phase 2: whoever creates a session-scoped key holds its secret, and that key reads the
// session's conversations. In privacy mode only a key listed in PRIVACY_PROVISIONER_KEY_IDS may give a
// key session access, so the dashboard admin cannot mint itself a way into a client's chats.
describe('AuthController in privacy mode', () => {
  const env = { ...process.env };
  const admin = { id: 'admin-key' } as ApiKey;
  const provisioner = { id: 'prov-key' } as ApiKey;
  const req = { method: 'POST', path: '/auth/api-keys' } as unknown as Request;
  let authService: { createApiKey: jest.Mock; findOne: jest.Mock; update: jest.Mock };
  let controller: AuthController;

  const key = (allowedSessions: string[] | null) => ({
    id: 'k1',
    name: 'k',
    role: 'operator',
    keyPrefix: 'owk_',
    allowedSessions,
    allowedIps: null,
    allowedChats: null,
    expiresAt: null,
    isActive: true,
    usageCount: 0,
    createdAt: new Date(),
  });

  beforeEach(() => {
    process.env.PRIVACY_MODE = 'true';
    process.env.PRIVACY_PROVISIONER_KEY_IDS = 'prov-key';
    authService = {
      createApiKey: jest.fn().mockResolvedValue({ apiKey: key(['s1']), rawKey: 'raw' }),
      findOne: jest.fn().mockResolvedValue(key(['s1', 's2'])),
      update: jest.fn().mockResolvedValue(key(['s1'])),
    };
    controller = new AuthController(
      authService as unknown as AuthService,
      {
        logInfo: jest.fn().mockResolvedValue(null),
      } as unknown as AuditService,
    );
  });

  afterEach(() => {
    process.env = { ...env };
  });

  const create = (dto: Partial<CreateApiKeyDto>, actor: ApiKey) => controller.create({ name: 'k', ...dto }, req, actor);
  const update = (dto: Partial<UpdateApiKeyDto>, actor: ApiKey) => controller.update('k1', dto, req, actor);

  it('refuses an admin creating a session-scoped key', async () => {
    await expect(create({ allowedSessions: ['s1'] }, admin)).rejects.toBeInstanceOf(ForbiddenException);
    expect(authService.createApiKey).not.toHaveBeenCalled();
  });

  it('lets the provisioner create one', async () => {
    await expect(create({ allowedSessions: ['s1'] }, provisioner)).resolves.toMatchObject({ apiKey: 'raw' });
  });

  it('lets an admin create a platform key, which reads no content', async () => {
    await expect(create({}, admin)).resolves.toMatchObject({ apiKey: 'raw' });
    await expect(create({ allowedSessions: [' '] }, admin)).resolves.toMatchObject({ apiKey: 'raw' });
  });

  it('refuses an admin scoping a platform key (whose secret the admin may hold)', async () => {
    authService.findOne.mockResolvedValue(key(null));
    await expect(update({ allowedSessions: ['s1'] }, admin)).rejects.toBeInstanceOf(ForbiddenException);
    expect(authService.update).not.toHaveBeenCalled();
  });

  it('refuses an admin adding a session to a scoped key', async () => {
    await expect(update({ allowedSessions: ['s1', 's3'] }, admin)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an admin narrow a scoped key, rename it or clear its sessions', async () => {
    await expect(update({ allowedSessions: ['s1'] }, admin)).resolves.toBeDefined();
    await expect(update({ name: 'renamed' }, admin)).resolves.toBeDefined();
    await expect(update({ allowedSessions: [] }, admin)).resolves.toBeDefined();
  });

  it('applies no restriction outside privacy mode', async () => {
    delete process.env.PRIVACY_MODE;
    await expect(create({ allowedSessions: ['s1'] }, admin)).resolves.toBeDefined();
  });
});

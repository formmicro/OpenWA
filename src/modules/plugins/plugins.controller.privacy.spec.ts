import { ForbiddenException } from '@nestjs/common';
import { PluginsController } from './plugins.controller';
import type { PluginsService } from './plugins.service';
import type { AuditService } from '../audit/audit.service';

// Privacy plan, Phase 2: a plugin runs in the gateway and its hooks see every message. In privacy mode no
// plugin code is installed through the API, and only plugins in PRIVACY_PLUGIN_ALLOWLIST are switched on.
describe('PluginsController in privacy mode', () => {
  const env = { ...process.env };
  const ok = { success: true, message: 'ok' };
  let service: Record<string, jest.Mock>;
  let controller: PluginsController;

  beforeEach(() => {
    process.env.PRIVACY_MODE = 'true';
    process.env.PRIVACY_PLUGIN_ALLOWLIST = 'reviewed';
    service = {
      installPackage: jest.fn().mockResolvedValue({ id: 'p', version: '1' }),
      installFromUrl: jest.fn().mockResolvedValue({ id: 'p', version: '1' }),
      updateFromUrl: jest.fn().mockResolvedValue({ id: 'p', version: '2' }),
      enable: jest.fn().mockResolvedValue(ok),
      disable: jest.fn().mockResolvedValue(ok),
      updateConfig: jest.fn().mockResolvedValue(ok),
      updateSessionConfig: jest.fn().mockReturnValue(ok),
      updateSessions: jest.fn().mockReturnValue({ id: 'p' }),
      uninstall: jest.fn().mockResolvedValue(ok),
    };
    controller = new PluginsController(
      service as unknown as PluginsService,
      {
        logInfo: jest.fn().mockResolvedValue(null),
      } as unknown as AuditService,
    );
  });

  afterEach(() => {
    process.env = { ...env };
  });

  it('refuses installing or updating plugin code', async () => {
    await expect(controller.install({ buffer: Buffer.from('zip') })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.installFromUrl({ url: 'https://x.test/p.zip' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update('reviewed', { url: 'https://x.test/p.zip' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.installPackage).not.toHaveBeenCalled();
    expect(service.installFromUrl).not.toHaveBeenCalled();
    expect(service.updateFromUrl).not.toHaveBeenCalled();
  });

  it('refuses switching on or configuring a plugin outside the allowlist', async () => {
    await expect(controller.enable('other')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.updateConfig('other', { config: {} })).rejects.toBeInstanceOf(ForbiddenException);
    expect(() => controller.updateSessionConfig('other', 's1', { config: {} })).toThrow(ForbiddenException);
    expect(() => controller.updateSessions('other', { sessions: ['*'] })).toThrow(ForbiddenException);
    expect(service.enable).not.toHaveBeenCalled();
  });

  it('allows a listed plugin, and always allows disabling and uninstalling', async () => {
    await expect(controller.enable('reviewed')).resolves.toEqual(ok);
    expect(controller.updateSessions('reviewed', { sessions: ['s1'] })).toEqual({ id: 'p' });
    await expect(controller.disable('other')).resolves.toEqual(ok);
    await expect(controller.uninstall('other')).resolves.toEqual(ok);
  });

  it('applies no restriction outside privacy mode', async () => {
    delete process.env.PRIVACY_MODE;
    await expect(controller.installFromUrl({ url: 'https://x.test/p.zip' })).resolves.toEqual({
      id: 'p',
      version: '1',
    });
    await expect(controller.enable('other')).resolves.toEqual(ok);
  });
});

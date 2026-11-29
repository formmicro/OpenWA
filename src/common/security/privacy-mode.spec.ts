import {
  isContentDenied,
  isMessageContentStorageEnabled,
  isPluginAllowedInPrivacyMode,
  isWebhookUrlAllowedInPrivacyMode,
  mayProvisionScopedKeys,
  privacyProvisionerKeyIds,
} from './privacy-mode';
import { ContentFreeTransformer } from '../transformers/content-free.transformer';

const ON = { PRIVACY_MODE: 'true' } as NodeJS.ProcessEnv;
const OFF = {} as NodeJS.ProcessEnv;

describe('privacy mode helpers', () => {
  it('denies content only to an unscoped key, and only with the flag on', () => {
    expect(isContentDenied({ allowedSessions: null }, ON)).toBe(true);
    expect(isContentDenied({ allowedSessions: [] }, ON)).toBe(true);
    expect(isContentDenied({ allowedSessions: ['s1'] }, ON)).toBe(false);
    expect(isContentDenied({ allowedSessions: null }, OFF)).toBe(false);
    expect(isContentDenied({ allowedSessions: null }, { PRIVACY_MODE: 'ture' })).toBe(false);
  });

  describe('provisioner', () => {
    const env = { ...ON, PRIVACY_PROVISIONER_KEY_IDS: ' prov-1 , ,prov-2' } as NodeJS.ProcessEnv;

    it('parses the id list, dropping blanks', () => {
      expect([...privacyProvisionerKeyIds(env)]).toEqual(['prov-1', 'prov-2']);
    });

    it('lets only a listed key hand out session access in privacy mode', () => {
      expect(mayProvisionScopedKeys({ id: 'prov-2' }, env)).toBe(true);
      expect(mayProvisionScopedKeys({ id: 'admin' }, env)).toBe(false);
      expect(mayProvisionScopedKeys(undefined, env)).toBe(false);
      expect(mayProvisionScopedKeys({ id: 'admin' }, ON)).toBe(false);
    });

    it('lets any admin provision outside privacy mode', () => {
      expect(mayProvisionScopedKeys({ id: 'admin' }, OFF)).toBe(true);
    });
  });

  it('allows only listed plugins in privacy mode', () => {
    const env = { ...ON, PRIVACY_PLUGIN_ALLOWLIST: 'chatwoot,typebot' } as NodeJS.ProcessEnv;
    expect(isPluginAllowedInPrivacyMode('typebot', env)).toBe(true);
    expect(isPluginAllowedInPrivacyMode('claude-agent', env)).toBe(false);
    expect(isPluginAllowedInPrivacyMode('claude-agent', ON)).toBe(false);
    expect(isPluginAllowedInPrivacyMode('claude-agent', OFF)).toBe(true);
  });

  describe('webhook hosts', () => {
    const env = { ...ON, PRIVACY_WEBHOOK_ALLOWED_HOSTS: 'bellagestao.com.br, Hooks.Example.' } as NodeJS.ProcessEnv;

    it('admits a listed host and its subdomains', () => {
      expect(isWebhookUrlAllowedInPrivacyMode('https://bellagestao.com.br/hook', env)).toBe(true);
      expect(isWebhookUrlAllowedInPrivacyMode('https://api.bellagestao.com.br/hook', env)).toBe(true);
      expect(isWebhookUrlAllowedInPrivacyMode('https://hooks.example/x', env)).toBe(true);
    });

    it('refuses any other host, including a look-alike suffix', () => {
      expect(isWebhookUrlAllowedInPrivacyMode('https://evilbellagestao.com.br/hook', env)).toBe(false);
      expect(isWebhookUrlAllowedInPrivacyMode('https://attacker.test/hook', env)).toBe(false);
      expect(isWebhookUrlAllowedInPrivacyMode('not a url', env)).toBe(false);
    });

    it('admits every host with no list, or outside privacy mode', () => {
      expect(isWebhookUrlAllowedInPrivacyMode('https://attacker.test/hook', ON)).toBe(true);
      expect(
        isWebhookUrlAllowedInPrivacyMode('https://attacker.test/hook', {
          PRIVACY_WEBHOOK_ALLOWED_HOSTS: 'bellagestao.com.br',
        }),
      ).toBe(true);
    });
  });
});

describe('STORE_MESSAGE_CONTENT and ContentFreeTransformer', () => {
  const saved = process.env.STORE_MESSAGE_CONTENT;
  afterEach(() => {
    if (saved === undefined) delete process.env.STORE_MESSAGE_CONTENT;
    else process.env.STORE_MESSAGE_CONTENT = saved;
  });

  it('stores content unless the flag is exactly false', () => {
    expect(isMessageContentStorageEnabled({})).toBe(true);
    expect(isMessageContentStorageEnabled({ STORE_MESSAGE_CONTENT: 'true' })).toBe(true);
    expect(isMessageContentStorageEnabled({ STORE_MESSAGE_CONTENT: 'false' })).toBe(false);
  });

  it('passes a value through while content is stored', () => {
    delete process.env.STORE_MESSAGE_CONTENT;
    expect(ContentFreeTransformer.to('hello')).toBe('hello');
    expect(ContentFreeTransformer.to({ media: { data: 'x' } })).toEqual({ media: { data: 'x' } });
  });

  it('writes NULL for content and leaves an absent column absent when storage is off', () => {
    process.env.STORE_MESSAGE_CONTENT = 'false';
    expect(ContentFreeTransformer.to('hello')).toBeNull();
    expect(ContentFreeTransformer.to({ media: { data: 'x' } })).toBeNull();
    // undefined is "column not in this write" (and a FindOperator without a value): it must stay undefined.
    expect(ContentFreeTransformer.to(undefined)).toBeUndefined();
    expect(ContentFreeTransformer.from('old row')).toBe('old row');
  });
});

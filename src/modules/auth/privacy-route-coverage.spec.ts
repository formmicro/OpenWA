// Structural guard for privacy mode (PRIVACY_MODE=true, src/common/security/privacy-mode.ts).
//
// In privacy mode the ApiKeyGuard is DEFAULT DENY for a key with no session restriction: it reaches
// only handlers marked @PlatformRoute (auth.decorators.ts), so a route added later stays closed to
// the platform. That alone is safe, but silent: a platform route that loses its mark answers 403, and
// a content route someone marks @PlatformRoute opens a conversation to the admin.
//
// This spec makes both visible:
//  1. Every non-@Public handler carries a privacy class, on the handler or its controller.
//  2. The set of handlers that resolve to 'platform' equals PLATFORM_HANDLERS below, exactly. Opening a
//     route to the platform therefore takes an edit here, next to the reason it reveals no conversation.
import { readdirSync, readFileSync } from 'fs';
import { basename, join } from 'path';

type PrivacyClass = 'platform' | 'content';

/**
 * Every handler a platform key may reach in privacy mode. Key: `<controller file> :: <handler>`.
 * Grouped by controller; each group says why it reveals no conversation.
 */
const PLATFORM_HANDLERS: ReadonlyMap<string, string> = new Map(
  (
    [
      // The audit trail records who did what to which resource; it carries no message text.
      ['audit.controller.ts', ['findAll'], 'audit rows carry actions and ids, not message content'],
      // Key lifecycle and self-validation. Phase 2 restricts what an admin may mint.
      ['auth.controller.ts', ['create', 'findAll', 'findOne', 'update', 'revoke', 'delete'], 'API-key administration'],
      ['auth-validate.controller.ts', ['validate'], 'self-validation of the calling key'],
      ['browser-session.controller.ts', ['createSession', 'getSession'], 'dashboard login'],
      // Infrastructure. Exports and imports are NOT here: an export carries message bodies and media, and an
      // import can plant a webhook, an automation rule or session credentials.
      ['infra-config.controller.ts', ['getConfig', 'saveConfig', 'requestRestart'], 'deployment configuration'],
      [
        'infra-status.controller.ts',
        ['getStatus', 'getEngines', 'getCurrentEngine', 'getUpdateCheck'],
        'process and dependency health',
      ],
      ['infra-storage.controller.ts', ['getStorageFileCount'], 'file counts'],
      [
        'plugins.controller.ts',
        [
          'findAll',
          'install',
          'installFromUrl',
          'catalog',
          'findOne',
          'enable',
          'disable',
          'updateConfig',
          'getConfigUi',
          'updateSessionConfig',
          'updateSessions',
          'update',
          'uninstall',
          'healthCheck',
        ],
        'plugin administration (Phase 2 limits which plugins may be installed)',
      ],
      ['settings.controller.ts', ['get'], 'deployment settings'],
      // Counts. topChats is stripped for platform keys in the controller.
      ['stats.controller.ts', ['getOverview', 'getMessageStats', 'getSessionStats'], 'aggregate counts'],
      // Session lifecycle: the account itself (phone, push name, status), never its chats.
      [
        'session.controller.ts',
        [
          'create',
          'findAll',
          'findOne',
          'getConfig',
          'updateConfig',
          'getProxy',
          'updateProxy',
          'delete',
          'start',
          'stop',
          'logout',
          'forceKill',
          'getQRCode',
          'requestPairingCode',
          'getStats',
        ],
        'session lifecycle and pairing',
      ],
    ] as const
  ).flatMap(([file, handlers, reason]) => handlers.map(h => [`${file} :: ${h}`, reason] as const)),
);

const ROUTE_DECORATOR = /@(Get|Post|Put|Patch|Delete|All|Sse|Head)\(/;

/** Each HTTP handler in `source` with its resolved privacy class (handler mark overrides the class mark). */
export function privacyClassesOf(source: string): Array<{ handler: string; kind: PrivacyClass | 'public' | null }> {
  const beforeClass = source.split('export class')[0] ?? '';
  const classPublic = /@Public\(\)/.test(beforeClass);
  const classKind: PrivacyClass | null = /@PlatformRoute\(\)/.test(beforeClass)
    ? 'platform'
    : /@ContentRoute\(\)/.test(beforeClass)
      ? 'content'
      : null;

  const out: Array<{ handler: string; kind: PrivacyClass | 'public' | null }> = [];
  const body = source.slice(beforeClass.length);
  // Handler names start lowercase, which skips a decorator argument such as a `FileInterceptor(` on
  // its own line inside a multi-line @UseInterceptors(...).
  const handlerRe = /((?:^ +@[\s\S]*?)?)^ +(?:async\s+)?([a-z][a-zA-Z0-9_]*)\s*\(/gm;
  for (let m = handlerRe.exec(body); m !== null; m = handlerRe.exec(body)) {
    const [, decorators, name] = m;
    if (name === 'constructor' || !ROUTE_DECORATOR.test(decorators)) continue;
    let kind: PrivacyClass | 'public' | null = classKind;
    if (/@PlatformRoute\(\)/.test(decorators)) kind = 'platform';
    else if (/@ContentRoute\(\)/.test(decorators)) kind = 'content';
    if (classPublic || /@Public\(\)/.test(decorators)) kind = 'public';
    out.push({ handler: name, kind });
  }
  return out;
}

function listControllerFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listControllerFiles(full));
    else if (entry.name.endsWith('.controller.ts') && !entry.name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function realHandlers(): Array<{ key: string; kind: PrivacyClass | 'public' | null }> {
  const modulesDir = join(__dirname, '..');
  return listControllerFiles(modulesDir).flatMap(file =>
    privacyClassesOf(readFileSync(file, 'utf8')).map(({ handler, kind }) => ({
      key: `${basename(file)} :: ${handler}`,
      kind,
    })),
  );
}

describe('privacy mode route classification', () => {
  it('resolves a handler mark over the controller mark', () => {
    const src = `
@PlatformRoute()
export class ThingController {
  @Get()
  list() {}

  @ContentRoute()
  @Get(':id/messages')
  messages() {}
}
`;
    expect(privacyClassesOf(src)).toEqual([
      { handler: 'list', kind: 'platform' },
      { handler: 'messages', kind: 'content' },
    ]);
  });

  it('reports an unmarked handler as unclassified', () => {
    const src = `
export class ThingController {
  @Get()
  list() {}
}
`;
    expect(privacyClassesOf(src)).toEqual([{ handler: 'list', kind: null }]);
  });

  it('every non-public handler carries a privacy class', () => {
    const unclassified = realHandlers()
      .filter(h => h.kind === null)
      .map(h => h.key);
    expect(unclassified).toEqual([]);
  });

  it('the platform handlers are exactly the pinned list', () => {
    const platform = realHandlers()
      .filter(h => h.kind === 'platform')
      .map(h => h.key)
      .sort();
    expect(platform).toEqual([...PLATFORM_HANDLERS.keys()].sort());
  });

  it('the conversation surfaces stay content', () => {
    const byKey = new Map(realHandlers().map(h => [h.key, h.kind]));
    for (const key of [
      'message.controller.ts :: getMessages',
      'message.controller.ts :: getChatHistory',
      'message.controller.ts :: sendText',
      'session.controller.ts :: getChats',
      'session.controller.ts :: getGroups',
      'session.controller.ts :: getPresence',
      'search.controller.ts :: search',
      'contact.controller.ts :: findAll',
      'webhooks-list.controller.ts :: findAll',
      'infra-data.controller.ts :: exportData',
      'infra-storage.controller.ts :: exportStorage',
      'infra-data.controller.ts :: importData',
      'infra-storage.controller.ts :: importStorage',
    ]) {
      expect([key, byKey.get(key)]).toEqual([key, 'content']);
    }
  });
});

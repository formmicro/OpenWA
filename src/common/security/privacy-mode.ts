import type { ApiKey } from '../../modules/auth/entities/api-key.entity';

/**
 * Privacy mode (PRIVACY_MODE=true, default off) — the platform administers but does not read.
 *
 * Rule: conversation content is reachable only with a key confined to specific sessions
 * (`allowedSessions` non-empty). A key with no session restriction — the dashboard admin, an
 * "all sessions" operator — is a PLATFORM key: it may create, start, stop and delete sessions, manage
 * keys and infrastructure, and read counts, but every surface that reveals a conversation (messages,
 * chats, contacts, groups, media, search, status, calls, ...) or decides where one is sent (webhooks,
 * automation rules, integration instances) refuses it, whatever its role.
 *
 * Enforced on every surface that can reach content:
 *  - REST: ApiKeyGuard, default deny — an unscoped key reaches only handlers marked @PlatformRoute().
 *  - WebSocket (/events): an unscoped key receives only PLATFORM_WS_EVENTS.
 *  - MCP: an unscoped key may run only tools marked `privacyPlatform`.
 *  - Bull Board (/admin/queues): disabled, since job payloads carry message bodies.
 *
 * The flag is read live from the environment (like REDIS_ENABLED in the WS adapter), so the guard,
 * the gateway, the MCP invoker and the raw-Express Bull Board mount all see the same value without
 * each needing ConfigService.
 */
export function isPrivacyModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PRIVACY_MODE === 'true';
}

/** A key with no session restriction: in privacy mode it administers the platform but reads no content. */
export function isPlatformKey(apiKey: Pick<ApiKey, 'allowedSessions'>): boolean {
  return (apiKey.allowedSessions?.length ?? 0) === 0;
}

/** Whether `apiKey` is refused conversation content right now. */
export function isContentDenied(
  apiKey: Pick<ApiKey, 'allowedSessions'>,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return isPrivacyModeEnabled(env) && isPlatformKey(apiKey);
}

export const PRIVACY_MODE_CONTENT_DENIED =
  'Privacy mode: conversation content requires an API key restricted to specific sessions';

/**
 * WebSocket events a platform key still receives in privacy mode: the session lifecycle only. Every
 * other event (messages, receipts, groups, calls, status, presence, polls) names a conversation.
 */
export const PLATFORM_WS_EVENTS: readonly string[] = [
  'session.status',
  'session.qr',
  'session.authenticated',
  'session.disconnected',
  'session.restriction',
];

/**
 * Ids of the keys allowed to mint or re-point a session-scoped key in privacy mode
 * (PRIVACY_PROVISIONER_KEY_IDS, comma-separated). Whoever creates a scoped key receives its secret, and
 * a scoped key reads content, so in privacy mode the dashboard admin may not create one: only the
 * provisioning application (Bella Gestão) whose key id is listed here. It is set in the environment, not
 * through the API, so an admin key cannot name itself.
 */
export function privacyProvisionerKeyIds(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.PRIVACY_PROVISIONER_KEY_IDS ?? '')
      .split(',')
      .map(id => id.trim())
      .filter(id => id.length > 0),
  );
}

/** Whether `apiKey` may hand out a session-scoped key right now. Always true outside privacy mode. */
export function mayProvisionScopedKeys(
  apiKey: Pick<ApiKey, 'id'> | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isPrivacyModeEnabled(env)) return true;
  return apiKey !== undefined && privacyProvisionerKeyIds(env).has(apiKey.id);
}

export const PRIVACY_MODE_PROVISIONING_DENIED =
  'Privacy mode: only a key listed in PRIVACY_PROVISIONER_KEY_IDS may give a key session access';

/**
 * Plugin ids that may be enabled, configured or activated for a session in privacy mode
 * (PRIVACY_PLUGIN_ALLOWLIST, comma-separated). A plugin runs inside the gateway and its hooks see every
 * message, so in privacy mode installing new code through the API is refused and only reviewed plugins
 * may be switched on.
 */
export function privacyPluginAllowlist(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.PRIVACY_PLUGIN_ALLOWLIST ?? '')
      .split(',')
      .map(id => id.trim())
      .filter(id => id.length > 0),
  );
}

/** Whether plugin `pluginId` may be enabled or configured right now. Always true outside privacy mode. */
export function isPluginAllowedInPrivacyMode(pluginId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !isPrivacyModeEnabled(env) || privacyPluginAllowlist(env).has(pluginId);
}

export const PRIVACY_MODE_PLUGIN_INSTALL_DENIED =
  'Privacy mode: installing or updating plugin code through the API is disabled';

export const PRIVACY_MODE_PLUGIN_DENIED = 'Privacy mode: this plugin is not in PRIVACY_PLUGIN_ALLOWLIST';

/**
 * Hosts a webhook may deliver to in privacy mode (PRIVACY_WEBHOOK_ALLOWED_HOSTS, comma-separated; an entry
 * also admits its subdomains). Empty or unset admits every host: the rule that only the client's own key
 * may register a webhook already holds, and this list additionally keeps a leaked client key from pointing
 * the session's messages at an arbitrary receiver.
 */
export function privacyWebhookAllowedHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.PRIVACY_WEBHOOK_ALLOWED_HOSTS ?? '')
    .split(',')
    .map(host => host.trim().toLowerCase().replace(/\.$/, ''))
    .filter(host => host.length > 0);
}

/** Whether a webhook may target `url` right now. Always true outside privacy mode or with no list set. */
export function isWebhookUrlAllowedInPrivacyMode(url: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isPrivacyModeEnabled(env)) return true;
  const allowed = privacyWebhookAllowedHosts(env);
  if (allowed.length === 0) return true;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  return allowed.some(entry => host === entry || host.endsWith(`.${entry}`));
}

export const PRIVACY_MODE_WEBHOOK_HOST_DENIED =
  'Privacy mode: the webhook host is not in PRIVACY_WEBHOOK_ALLOWED_HOSTS';

/**
 * Whether conversation content is written to the database (STORE_MESSAGE_CONTENT, default true). With it
 * false the `messages` row keeps ids, chat, direction, type, time and delivery status, and drops the text,
 * the contact's name and the media; status updates keep no caption or media. Independent of PRIVACY_MODE:
 * it decides whether the gateway keeps a history at all (plan §12, decision 1).
 */
export function isMessageContentStorageEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.STORE_MESSAGE_CONTENT !== 'false';
}

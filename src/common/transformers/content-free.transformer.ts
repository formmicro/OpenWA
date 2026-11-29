import type { ValueTransformer } from 'typeorm';
import { isMessageContentStorageEnabled } from '../security/privacy-mode';

/**
 * Phase 3 of the privacy plan (docs/plano-privacidade-lgpd.md §8): with STORE_MESSAGE_CONTENT=false, a
 * column carrying conversation content (message text, the contact's name, the media/quote/poll metadata,
 * a status caption) is written as NULL.
 *
 * A transformer rather than a change at each write site: it acts on the value on its way into the
 * database only, so the in-memory row the projector hands to webhooks, the WebSocket and the API response
 * keeps its content, and every writer (save, insert, query-builder insert/update, the metadata merges)
 * goes through it without having to remember. Reads pass through: a row stored before the switch still
 * reads back until the retention sweep or the one-off purge clears it.
 */
export const ContentFreeTransformer: ValueTransformer = {
  to: (value: unknown) => (isMessageContentStorageEnabled() ? value : value === undefined ? undefined : null),
  from: (value: unknown) => value,
};

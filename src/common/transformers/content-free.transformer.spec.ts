import { DataSource } from 'typeorm';
import { Message } from '../../modules/message/entities/message.entity';
import { MessageBatch } from '../../modules/message/entities/message-batch.entity';
import { StatusUpdate } from '../../modules/status-store/entities/status-update.entity';
import { MessageRetentionService } from '../../modules/message/message-retention.service';

// Phase 3 of the privacy plan: with STORE_MESSAGE_CONTENT=false, the database never receives message text,
// the contact's name or the media metadata, on every write path the gateway uses, while the object the
// caller holds keeps its content for the webhook, WebSocket and API response built from it.
describe('STORE_MESSAGE_CONTENT=false keeps content out of the database', () => {
  let ds: DataSource;
  const saved = process.env.STORE_MESSAGE_CONTENT;
  const row = { sessionId: 's', chatId: 'c@c.us', from: 'c@c.us', to: 'me', type: 'text' };
  const stored = (table: string, columns: string[]): Promise<Record<string, unknown>[]> =>
    ds.query(`SELECT ${columns.map(c => `"${c}"`).join(', ')} FROM "${table}" ORDER BY "waMessageId"`);

  beforeAll(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Message, MessageBatch, StatusUpdate],
      synchronize: true,
    });
    await ds.initialize();
  });

  afterAll(() => ds.destroy());

  beforeEach(async () => {
    process.env.STORE_MESSAGE_CONTENT = 'false';
    await ds.getRepository(Message).clear();
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.STORE_MESSAGE_CONTENT;
    else process.env.STORE_MESSAGE_CONTENT = saved;
  });

  it('save, insert, query-builder insert and update all store NULL content', async () => {
    const repo = ds.getRepository(Message);
    const entity = repo.create({
      ...row,
      waMessageId: 'w1',
      body: 'segredo',
      chatName: 'Maria',
      metadata: { media: { data: 'aGk=' } },
    });
    await repo.save(entity);
    await repo.insert({ ...row, waMessageId: 'w2', body: 'outro', chatName: 'João' });
    await repo
      .createQueryBuilder()
      .insert()
      .values([{ ...row, waMessageId: 'w3', body: 'terceiro', metadata: { poll: { name: 'q' } } }])
      .orIgnore()
      .execute();
    await repo.update({ waMessageId: 'w2' }, { body: 'editado', metadata: { quotedMessage: { body: 'x' } } });

    expect(await stored('messages', ['waMessageId', 'body', 'chatName', 'metadata', 'type', 'chatId'])).toEqual([
      { waMessageId: 'w1', body: null, chatName: null, metadata: null, type: 'text', chatId: 'c@c.us' },
      { waMessageId: 'w2', body: null, chatName: null, metadata: null, type: 'text', chatId: 'c@c.us' },
      { waMessageId: 'w3', body: null, chatName: null, metadata: null, type: 'text', chatId: 'c@c.us' },
    ]);
    // The caller's object is untouched: the webhook and the API response are built from it.
    expect(entity.body).toBe('segredo');
    expect(entity.chatName).toBe('Maria');
  });

  it('a status update keeps no caption or contact name', async () => {
    const repo = ds.getRepository(StatusUpdate);
    await repo.save(
      repo.create({
        sessionId: 's',
        contactJid: 'c@s.whatsapp.net',
        contactName: 'Maria',
        contactPushName: 'Mari',
        waStatusId: 'st1',
        type: 'text',
        caption: 'minha legenda',
        mediaOmitted: false,
        postedAt: 1,
        expiresAt: 2,
      }),
    );
    expect(await ds.query('SELECT "caption", "contactName", "contactPushName" FROM "status_updates"')).toEqual([
      { caption: null, contactName: null, contactPushName: null },
    ]);
  });

  it('still stores content when the flag is not false', async () => {
    delete process.env.STORE_MESSAGE_CONTENT;
    await ds.getRepository(Message).insert({ ...row, waMessageId: 'w1', body: 'oi', chatName: 'Ana' });
    expect(await stored('messages', ['body', 'chatName'])).toEqual([{ body: 'oi', chatName: 'Ana' }]);
  });

  it('the retention service scrubs rows written before the switch, keeping the rows themselves', async () => {
    delete process.env.STORE_MESSAGE_CONTENT;
    const repo = ds.getRepository(Message);
    await repo.insert([
      { ...row, waMessageId: 'w1', body: 'antigo', chatName: 'Ana', metadata: { media: { data: 'x' } } },
      { ...row, waMessageId: 'w2', body: 'antigo 2' },
      { ...row, waMessageId: 'w3' },
    ]);
    process.env.STORE_MESSAGE_CONTENT = 'false';
    const service = new MessageRetentionService(repo, ds.getRepository(MessageBatch));
    expect(await service.scrubContent()).toBe(2);
    expect(await stored('messages', ['waMessageId', 'body', 'chatName', 'metadata'])).toEqual([
      { waMessageId: 'w1', body: null, chatName: null, metadata: null },
      { waMessageId: 'w2', body: null, chatName: null, metadata: null },
      { waMessageId: 'w3', body: null, chatName: null, metadata: null },
    ]);
    expect(await service.scrubContent()).toBe(0);
  });
});

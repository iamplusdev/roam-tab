import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 所有表按 v0.2 方案第 3.7 节定义。
 * HLC 拆成三列存储（p/c/id），便于索引与查询。
 * 工作区数据表均带 owner_id：账号模式按账号隔离，无账号模式统一归属 'local'。
 */

export const nodes = sqliteTable('nodes', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().default('local'),
  type: text('type', { enum: ['link', 'folder', 'widget'] }).notNull(),
  parentId: text('parent_id'),
  orderIndex: integer('order_index').notNull().default(0),
  name: text('name').notNull(),
  groupId: text('group_id'),

  // link 专有
  url: text('url'),
  network: text('network', { enum: ['public4', 'public6', 'lan', 'mesh'] }),
  /** 多范围地址表 JSON：{ public4?: string; public6?: string; lan?: string; mesh?: string }（兼容历史 public 键） */
  urlsJson: text('urls_json'),
  iconType: text('icon_type', { enum: ['favicon', 'builtin', 'upload'] }),
  iconUrl: text('icon_url'),
  iconName: text('icon_name'),
  iconRef: text('icon_ref'),

  // folder 专有
  isExpanded: integer('is_expanded', { mode: 'boolean' }).default(true),

  // widget 专有
  widgetType: text('widget_type', { enum: ['weather', 'calendar'] }),
  widgetConfigJson: text('widget_config_json'),

  // HLC
  hlcP: integer('hlc_p').notNull(),
  hlcC: integer('hlc_c').notNull(),
  hlcId: text('hlc_id').notNull(),

  createdAt: integer('created_at').notNull(),
  deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
  deletedAt: integer('deleted_at'),
});

export const tombstones = sqliteTable(
  'tombstones',
  {
    ownerId: text('owner_id').notNull().default('local'),
    nodeId: text('node_id').notNull(),
    hlcP: integer('hlc_p').notNull(),
    hlcC: integer('hlc_c').notNull(),
    hlcId: text('hlc_id').notNull(),
    deletedAt: integer('deleted_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.nodeId] })],
);

export const folderOrders = sqliteTable(
  'folder_orders',
  {
    ownerId: text('owner_id').notNull().default('local'),
    folderId: text('folder_id').notNull(),
    idsJson: text('ids_json').notNull(),
    hlcP: integer('hlc_p').notNull(),
    hlcC: integer('hlc_c').notNull(),
    hlcId: text('hlc_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.folderId] })],
);

export const conflictLog = sqliteTable('conflict_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  ownerId: text('owner_id').notNull().default('local'),
  nodeId: text('node_id').notNull(),
  field: text('field'),
  localP: integer('local_p').notNull(),
  localC: integer('local_c').notNull(),
  localId: text('local_id').notNull(),
  remoteP: integer('remote_p').notNull(),
  remoteC: integer('remote_c').notNull(),
  remoteId: text('remote_id').notNull(),
  resolution: text('resolution', { enum: ['local', 'remote', 'structure'] }).notNull(),
  detectedAt: integer('detected_at').notNull(),
});

export const settings = sqliteTable(
  'settings',
  {
    ownerId: text('owner_id').notNull().default('local'),
    key: text('key').notNull(),
    valueJson: text('value_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.key] })],
);

export const syncState = sqliteTable(
  'sync_state',
  {
    ownerId: text('owner_id').notNull().default('local'),
    key: text('key').notNull(),
    etag: text('etag'),
    lastSyncedAt: integer('last_synced_at'),
    status: text('status'),
    lastError: text('last_error'),
    capabilitiesJson: text('capabilities_json'),
    deviceId: text('device_id'),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.key] })],
);

export const discoveries = sqliteTable('discoveries', {
  containerId: text('container_id').primaryKey(),
  name: text('name').notNull(),
  portsJson: text('ports_json').notNull(),
  discoveredAt: integer('discovered_at').notNull(),
});

export const iconFiles = sqliteTable(
  'icon_files',
  {
    ownerId: text('owner_id').notNull().default('local'),
    ref: text('ref').notNull(),
    filename: text('filename').notNull(),
    hash: text('hash').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.ref] })],
);

export const wallpaperFiles = sqliteTable(
  'wallpaper_files',
  {
    ownerId: text('owner_id').notNull().default('local'),
    ref: text('ref').notNull(),
    filename: text('filename').notNull(),
    hash: text('hash').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.ref] })],
);

export const opQueue = sqliteTable('op_queue', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().default('local'),
  hlcP: integer('hlc_p').notNull(),
  hlcC: integer('hlc_c').notNull(),
  hlcId: text('hlc_id').notNull(),
  type: text('type', { enum: ['upsert', 'move', 'delete'] }).notNull(),
  nodeId: text('node_id').notNull(),
  payloadJson: text('payload_json'),
  createdAt: integer('created_at').notNull(),
});

export const backups = sqliteTable('backups', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().default('local'),
  createdAt: integer('created_at').notNull(),
  nodeCount: integer('node_count').notNull(),
  payloadJson: text('payload_json').notNull(),
});

export const authUsers = sqliteTable('auth_users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  /** scrypt$<salt hex>$<hash hex> */
  passwordHash: text('password_hash').notNull(),
  /** 一次性恢复码的 scrypt 哈希，用于忘记密码时自助重置 */
  recoveryHash: text('recovery_hash').notNull(),
  /** admin：管理员（首个账号），可管理账号；user：普通账号 */
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  /** 被管理员禁用后无法登录，已有会话同时失效 */
  disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const authSessions = sqliteTable('auth_sessions', {
  /** 会话令牌的 SHA-256 哈希，库文件泄露也无法直接冒充登录 */
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

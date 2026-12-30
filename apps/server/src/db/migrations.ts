/** 迁移脚本内联为字符串，随 tsup 打包，避免运行时依赖外部 .sql 文件 */
export interface Migration {
  version: string;
  sql: string;
}

export const migrations: Migration[] = [
  {
    version: '0001_init',
    sql: `
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('link', 'folder')),
  parent_id TEXT,
  order_index INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  url TEXT,
  icon_type TEXT CHECK (icon_type IN ('favicon', 'builtin', 'upload')),
  icon_url TEXT,
  icon_name TEXT,
  icon_ref TEXT,
  is_expanded INTEGER DEFAULT 1,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
CREATE INDEX IF NOT EXISTS idx_nodes_order ON nodes(parent_id, order_index);

CREATE TABLE IF NOT EXISTS tombstones (
  node_id TEXT PRIMARY KEY,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS folder_orders (
  folder_id TEXT PRIMARY KEY,
  ids_json TEXT NOT NULL,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conflict_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  field TEXT,
  local_p INTEGER NOT NULL,
  local_c INTEGER NOT NULL,
  local_id TEXT NOT NULL,
  remote_p INTEGER NOT NULL,
  remote_c INTEGER NOT NULL,
  remote_id TEXT NOT NULL,
  resolution TEXT NOT NULL,
  detected_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  etag TEXT,
  last_synced_at INTEGER,
  status TEXT,
  last_error TEXT,
  capabilities_json TEXT,
  device_id TEXT
);

CREATE TABLE IF NOT EXISTS discoveries (
  container_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ports_json TEXT NOT NULL,
  discovered_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS icon_files (
  ref TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  hash TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS op_queue (
  id TEXT PRIMARY KEY,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  type TEXT NOT NULL,
  node_id TEXT NOT NULL,
  payload_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
`,
  },
  {
    version: '0002_backups',
    sql: `
CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  node_count INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
`,
  },
  {
    version: '0003_node_network',
    sql: `
ALTER TABLE nodes ADD COLUMN network TEXT;
`,
  },
  {
    version: '0004_node_group',
    sql: `
ALTER TABLE nodes ADD COLUMN group_id TEXT;
`,
  },
  {
    version: '0005_node_urls',
    sql: `
ALTER TABLE nodes ADD COLUMN urls_json TEXT;
`,
  },
  {
    // 网格占位模式：根级序号按分组独立计数；重新整理历史序号（保持当前相对顺序，不产生空位）
    version: '0006_grid_slots',
    sql: `
UPDATE nodes SET group_id = COALESCE(
  (SELECT json_extract(value_json, '$.groups[0].id') FROM settings WHERE key = 'main'),
  'default'
)
WHERE parent_id IS NULL AND deleted = 0 AND (group_id IS NULL OR group_id = '');

UPDATE nodes SET group_id = (SELECT f.group_id FROM nodes f WHERE f.id = nodes.parent_id)
WHERE parent_id IS NOT NULL AND deleted = 0;

UPDATE nodes SET order_index = (
  SELECT COUNT(*) FROM nodes AS n2
  WHERE n2.deleted = 0
    AND (
      (nodes.parent_id IS NOT NULL AND n2.parent_id = nodes.parent_id)
      OR (nodes.parent_id IS NULL AND n2.parent_id IS NULL AND COALESCE(n2.group_id, '') = COALESCE(nodes.group_id, ''))
    )
    AND (n2.order_index < nodes.order_index OR (n2.order_index = nodes.order_index AND n2.id < nodes.id))
)
WHERE deleted = 0;
`,
  },
  {
    // 敏感凭据独立加密存储：明文密码不再复用 sync_state.etag 列
    // 旧值由 SecretStore.migrateLegacyWebDavPassword 在启动时迁移并抹除
    version: '0007_app_secrets',
    sql: `
CREATE TABLE IF NOT EXISTS app_secrets (
  key TEXT PRIMARY KEY,
  cipher TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`,
  },
  {
    // 本地账号体系：密码与恢复码均以 scrypt 加盐哈希存储，会话仅存令牌哈希
    version: '0008_accounts',
    sql: `
CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);
`,
  },
  {
    // 按账号隔离数据：所有工作区表增加 owner_id，旧数据归属本地工作区 'local'
    // 首个账号注册时整体认领（见 AccountService.claimLocalWorkspace）
    version: '0009_owner_scope',
    sql: `
ALTER TABLE auth_users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE auth_users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE nodes ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE conflict_log ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE op_queue ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE backups ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
CREATE INDEX IF NOT EXISTS idx_nodes_owner ON nodes(owner_id);
CREATE INDEX IF NOT EXISTS idx_conflict_log_owner ON conflict_log(owner_id);
CREATE INDEX IF NOT EXISTS idx_op_queue_owner ON op_queue(owner_id);
CREATE INDEX IF NOT EXISTS idx_backups_owner ON backups(owner_id);

CREATE TABLE settings_v2 (
  owner_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (owner_id, key)
);
INSERT INTO settings_v2 (owner_id, key, value_json) SELECT 'local', key, value_json FROM settings;
DROP TABLE settings;
ALTER TABLE settings_v2 RENAME TO settings;

CREATE TABLE sync_state_v2 (
  owner_id TEXT NOT NULL,
  key TEXT NOT NULL,
  etag TEXT,
  last_synced_at INTEGER,
  status TEXT,
  last_error TEXT,
  capabilities_json TEXT,
  device_id TEXT,
  PRIMARY KEY (owner_id, key)
);
INSERT INTO sync_state_v2 (owner_id, key, etag, last_synced_at, status, last_error, capabilities_json, device_id)
  SELECT 'local', key, etag, last_synced_at, status, last_error, capabilities_json, device_id FROM sync_state;
DROP TABLE sync_state;
ALTER TABLE sync_state_v2 RENAME TO sync_state;

CREATE TABLE tombstones_v2 (
  owner_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, node_id)
);
INSERT INTO tombstones_v2 (owner_id, node_id, hlc_p, hlc_c, hlc_id, deleted_at)
  SELECT 'local', node_id, hlc_p, hlc_c, hlc_id, deleted_at FROM tombstones;
DROP TABLE tombstones;
ALTER TABLE tombstones_v2 RENAME TO tombstones;

CREATE TABLE folder_orders_v2 (
  owner_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  ids_json TEXT NOT NULL,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  PRIMARY KEY (owner_id, folder_id)
);
INSERT INTO folder_orders_v2 (owner_id, folder_id, ids_json, hlc_p, hlc_c, hlc_id)
  SELECT 'local', folder_id, ids_json, hlc_p, hlc_c, hlc_id FROM folder_orders;
DROP TABLE folder_orders;
ALTER TABLE folder_orders_v2 RENAME TO folder_orders;

CREATE TABLE icon_files_v2 (
  owner_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  filename TEXT NOT NULL,
  hash TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, ref)
);
INSERT INTO icon_files_v2 (owner_id, ref, filename, hash, mime, size, created_at)
  SELECT 'local', ref, filename, hash, mime, size, created_at FROM icon_files;
DROP TABLE icon_files;
ALTER TABLE icon_files_v2 RENAME TO icon_files;
`,
  },
  {
    // 上传壁纸：与图标一致的内容寻址本地资产，按账号隔离，不纳入 WebDAV 快照
    version: '0010_wallpaper_files',
    sql: `
CREATE TABLE IF NOT EXISTS wallpaper_files (
  owner_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  filename TEXT NOT NULL,
  hash TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, ref)
);
`,
  },
  {
    // 小组件节点：重建 nodes 表以扩展 type 约束，并保存 widget_type / widget_config_json
    version: '0011_widget_nodes',
    sql: `
CREATE TABLE nodes_v2 (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'local',
  type TEXT NOT NULL CHECK (type IN ('link', 'folder', 'widget')),
  parent_id TEXT,
  order_index INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  url TEXT,
  network TEXT,
  urls_json TEXT,
  icon_type TEXT CHECK (icon_type IN ('favicon', 'builtin', 'upload')),
  icon_url TEXT,
  icon_name TEXT,
  icon_ref TEXT,
  is_expanded INTEGER DEFAULT 1,
  widget_type TEXT CHECK (widget_type IN ('weather', 'calendar')),
  widget_config_json TEXT,
  hlc_p INTEGER NOT NULL,
  hlc_c INTEGER NOT NULL,
  hlc_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER,
  group_id TEXT
);
INSERT INTO nodes_v2 (
  id, owner_id, type, parent_id, order_index, name, url, network, urls_json,
  icon_type, icon_url, icon_name, icon_ref, is_expanded,
  hlc_p, hlc_c, hlc_id, created_at, deleted, deleted_at, group_id
)
SELECT
  id, owner_id, type, parent_id, order_index, name, url, network, urls_json,
  icon_type, icon_url, icon_name, icon_ref, is_expanded,
  hlc_p, hlc_c, hlc_id, created_at, deleted, deleted_at, group_id
FROM nodes;
DROP TABLE nodes;
ALTER TABLE nodes_v2 RENAME TO nodes;
CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
CREATE INDEX IF NOT EXISTS idx_nodes_order ON nodes(parent_id, order_index);
CREATE INDEX IF NOT EXISTS idx_nodes_owner ON nodes(owner_id);
`,
  },
];

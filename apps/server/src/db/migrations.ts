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
];

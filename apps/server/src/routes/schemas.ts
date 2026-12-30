import { NETWORK_SCOPES } from '@roamtab/shared';

/**
 * 关键写路由的最小 JSON Schema（Fastify 内置 Ajv 校验）。
 * 只约束必填项、类型与上界，不禁用额外属性，避免破坏既有宽松合并语义与旧客户端。
 */
const text = { type: ['string', 'null'] as const, maxLength: 2048 };
const nullableScope = { type: ['string', 'null'] as const, enum: [...NETWORK_SCOPES, 'public', null] };

export const settingsBody = {
  type: 'object' as const,
};

export const nodeCreateBody = {
  type: 'object' as const,
  required: ['name', 'type'],
  properties: {
    name: { type: 'string' as const, minLength: 1, maxLength: 200 },
    type: { enum: ['link', 'folder', 'widget'] },
    widgetType: { type: ['string', 'null'] as const, enum: ['weather', 'calendar', null] },
    widgetConfig: { type: ['object', 'null'] as const },
    url: text,
    network: nullableScope,
    urls: { type: ['object', 'null'] as const },
    groupId: text,
    parentId: text,
    iconType: { type: ['string', 'null'] as const, enum: ['favicon', 'builtin', 'upload', null] },
    iconUrl: text,
    iconName: text,
    iconRef: text,
    orderIndex: { type: 'number' as const },
    isExpanded: { type: 'boolean' as const },
  },
};

export const nodePatchBody = {
  type: 'object' as const,
  properties: {
    name: { type: 'string' as const, minLength: 1, maxLength: 200 },
    type: { enum: ['link', 'folder', 'widget'] },
    widgetType: { type: ['string', 'null'] as const, enum: ['weather', 'calendar', null] },
    widgetConfig: { type: ['object', 'null'] as const },
    url: text,
    network: nullableScope,
    urls: { type: ['object', 'null'] as const },
    groupId: text,
    parentId: text,
    iconType: { type: ['string', 'null'] as const, enum: ['favicon', 'builtin', 'upload', null] },
    iconUrl: text,
    iconName: text,
    iconRef: text,
    orderIndex: { type: 'number' as const },
  },
};

export const reorderBody = {
  type: 'object' as const,
  required: ['items'],
  properties: {
    items: {
      type: 'array' as const,
      maxItems: 2000,
      items: {
        type: 'object' as const,
        required: ['id', 'orderIndex'],
        properties: {
          id: { type: 'string' as const, minLength: 1 },
          orderIndex: { type: 'number' as const },
          parentId: text,
        },
      },
    },
  },
};

export const groupBody = {
  type: 'object' as const,
  required: ['sourceId', 'targetId'],
  properties: {
    sourceId: { type: 'string' as const, minLength: 1 },
    targetId: { type: 'string' as const, minLength: 1 },
    name: text,
  },
};

export const groupIdBody = {
  type: 'object' as const,
  required: ['groupId'],
  properties: { groupId: { type: 'string' as const, minLength: 1 } },
};

export const importBody = {
  type: 'object' as const,
  required: ['schemaVersion', 'nodes'],
  properties: {
    schemaVersion: { const: 1 },
    nodes: { type: 'array' as const, maxItems: 10_000 },
    settings: { type: 'object' as const },
  },
};

export const iconUploadBody = {
  type: 'object' as const,
  required: ['mime', 'data'],
  properties: {
    filename: { type: 'string' as const, maxLength: 200 },
    mime: { type: 'string' as const, maxLength: 100 },
    data: { type: 'string' as const, maxLength: 700_000 },
  },
};

export const iconFetchBody = {
  type: 'object' as const,
  required: ['url'],
  properties: {
    url: { type: 'string' as const, minLength: 1, maxLength: 2048 },
  },
};

/** 8MB 图片的 base64 约 10.7MB，放宽字符串上界由 WallpaperService 再做精确大小校验 */
export const wallpaperUploadBody = {
  type: 'object' as const,
  required: ['mime', 'data'],
  properties: {
    filename: { type: 'string' as const, maxLength: 200 },
    mime: { type: 'string' as const, maxLength: 100 },
    data: { type: 'string' as const, maxLength: 11_500_000 },
  },
};

export const pinBody = {
  type: 'object' as const,
  required: ['url'],
  properties: {
    url: { type: 'string' as const, minLength: 1, maxLength: 2048 },
    name: text,
    network: nullableScope,
    urls: { type: ['object', 'null'] as const },
    groupId: text,
    iconName: text,
    iconUrl: text,
    iconType: { type: 'string' as const, enum: ['favicon', 'builtin'] },
  },
};

const shortText = { type: 'string' as const, maxLength: 256 };

export const registerBody = {
  type: 'object' as const,
  required: ['username', 'password'],
  properties: {
    username: shortText,
    password: shortText,
    displayName: shortText,
  },
};

export const loginBody = {
  type: 'object' as const,
  required: ['username', 'password'],
  properties: {
    username: shortText,
    password: shortText,
  },
};

export const resetPasswordBody = {
  type: 'object' as const,
  required: ['username', 'recoveryCode', 'newPassword'],
  properties: {
    username: shortText,
    recoveryCode: shortText,
    newPassword: shortText,
  },
};

export const changePasswordBody = {
  type: 'object' as const,
  required: ['currentPassword', 'newPassword'],
  properties: {
    currentPassword: shortText,
    newPassword: shortText,
  },
};

export const recoveryCodeBody = {
  type: 'object' as const,
  required: ['password'],
  properties: { password: shortText },
};

export const userPatchBody = {
  type: 'object' as const,
  required: ['disabled'],
  properties: { disabled: { type: 'boolean' as const } },
};

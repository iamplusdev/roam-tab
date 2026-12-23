/** 无账号模式 / 旧数据所属的本地工作区 owner */
export const LOCAL_OWNER = 'local';
/** 系统级记录（如全局 HLC 设备 ID）使用的虚拟 owner，不归属任何账号 */
export const SYSTEM_OWNER = '__system__';

/**
 * WebDAV 密码在 app_secrets 中的键：本地工作区沿用历史键名（保持旧密文可直接解密），
 * 账号工作区按 owner 分键，互不可见。
 */
export function webdavSecretKey(ownerId: string): string {
  return ownerId === LOCAL_OWNER ? 'webdav_password' : `webdav:${ownerId}`;
}

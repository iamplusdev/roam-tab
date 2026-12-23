import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, LogOut, ShieldCheck, UserPlus, UserRound, X } from 'lucide-react';
import { Modal } from './Modal';
import { authApi, type AdminUser, type AuthState } from '../lib/api';
import { clearLocalSnapshot } from '../lib/local-snapshot';

export type AccountMode = 'login' | 'register' | 'reset' | 'account';

interface Props {
  open: boolean;
  initialMode?: AccountMode;
  /** 会话失效强制登录时不可关闭 */
  dismissible?: boolean;
  onClose: () => void;
}

const MODE_LABELS: Record<'login' | 'register' | 'reset', string> = {
  login: '登录',
  register: '注册',
  reset: '重置密码',
};

const inputClass =
  'mt-1.5 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-400 dark:border-white/15 dark:bg-white/5 dark:text-slate-100 dark:focus:border-blue-400';
const labelClass = 'block text-xs font-medium text-slate-500 dark:text-slate-400';
const primaryBtn =
  'mt-4 w-full rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white transition hover:bg-blue-500 active:scale-[0.98] disabled:opacity-60';
const ghostBtn =
  'w-full rounded-xl border border-slate-200 py-2 text-xs font-medium text-slate-600 transition hover:bg-black/5 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/10';

/** 本地账号中心：登录、注册（含一次性恢复码）、恢复码重置密码、已登录修改密码/退出 */
export function AccountDialog({ open, initialMode = 'login', dismissible = true, onClose }: Props) {
  const [state, setState] = useState<AuthState | null>(null);
  const [mode, setMode] = useState<AccountMode>(initialMode);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // 管理员：账号管理
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');

  const loadUsers = useCallback(async () => {
    try {
      const res = await authApi.listUsers();
      setUsers(res.users);
    } catch {
      // 非管理员或接口不可用时忽略
    }
  }, []);

  const loadState = useCallback(async () => {
    try {
      const next = await authApi.state();
      setState(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法连接账号服务');
      return null;
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setNotice('');
    setIssuedCode(null);
    setCopied(false);
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryCode('');
    void loadState().then((next) => {
      if (!next) return;
      if (next.authenticated) {
        setMode(next.hasAccounts ? 'account' : initialMode === 'account' ? 'account' : 'register');
        if (next.user?.role === 'admin') {
          void loadUsers();
        } else {
          setUsers([]);
        }
      } else {
        setMode(!next.allowRegistration && initialMode === 'register' ? 'login' : initialMode);
      }
    });
  }, [open, initialMode, loadState, loadUsers]);

  if (!open) return null;

  const close = () => { if (dismissible) onClose(); };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: 'login' | 'register' | 'reset') => {
    setMode(next);
    setError('');
    setNotice('');
    setIssuedCode(null);
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryCode('');
  };

  const submitLogin = () => run(async () => {
    if (!username.trim() || !password) { setError('请输入用户名和密码'); return; }
    await authApi.login({ username: username.trim(), password });
    clearLocalSnapshot();
    window.location.reload();
  });

  const submitRegister = () => run(async () => {
    if (!username.trim() || !password) { setError('请输入用户名和密码'); return; }
    if (password.length < 8) { setError('密码至少 8 位'); return; }
    if (confirmPassword && password !== confirmPassword) { setError('两次输入的密码不一致'); return; }
    const res = await authApi.register({ username: username.trim(), password, displayName: displayName.trim() || undefined });
    clearLocalSnapshot();
    setIssuedCode(res.recoveryCode);
    setMode('account');
    const next = await loadState();
    if (next?.user?.role === 'admin') void loadUsers();
  });

  const submitReset = () => run(async () => {
    if (!username.trim() || !recoveryCode.trim() || !newPassword) {
      setError('请填写用户名、恢复码和新密码');
      return;
    }
    if (newPassword.length < 8) { setError('新密码至少 8 位'); return; }
    if (confirmPassword && newPassword !== confirmPassword) { setError('两次输入的新密码不一致'); return; }
    await authApi.resetPassword({
      username: username.trim(),
      recoveryCode: recoveryCode.trim(),
      newPassword,
    });
    setNotice('密码已重置，请使用新密码登录');
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryCode('');
    switchMode('login');
    setNotice('密码已重置，请使用新密码登录');
  });

  const submitChangePassword = () => run(async () => {
    if (!password || !newPassword) { setError('请填写当前密码和新密码'); return; }
    if (newPassword.length < 8) { setError('新密码至少 8 位'); return; }
    if (confirmPassword && newPassword !== confirmPassword) { setError('两次输入的新密码不一致'); return; }
    await authApi.changePassword({ currentPassword: password, newPassword });
    setNotice('密码已更新，其它设备的登录已失效');
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
  });

  const submitRecoveryCode = () => run(async () => {
    if (!password) { setError('请输入当前密码以验证身份'); return; }
    const res = await authApi.regenerateRecoveryCode({ password });
    setIssuedCode(res.recoveryCode);
    setCopied(false);
    setPassword('');
  });

  const submitLogout = () => run(async () => {
    await authApi.logout();
    clearLocalSnapshot();
    window.location.reload();
  });

  const submitCreateUser = () => run(async () => {
    if (!newUsername.trim() || !newUserPassword) { setError('请填写用户名和密码'); return; }
    if (newUserPassword.length < 8) { setError('新账号密码至少 8 位'); return; }
    const res = await authApi.createUser({
      username: newUsername.trim(),
      password: newUserPassword,
      displayName: newDisplayName.trim() || undefined,
    });
    setIssuedCode(res.recoveryCode);
    setCopied(false);
    setNewUsername('');
    setNewDisplayName('');
    setNewUserPassword('');
    setShowCreate(false);
    await loadUsers();
  });

  const toggleUserDisabled = (user: AdminUser) => run(async () => {
    await authApi.setUserDisabled(user.id, !user.disabled);
    await loadUsers();
  });

  const resetUserRecoveryCode = (user: AdminUser) => run(async () => {
    const res = await authApi.resetUserRecoveryCode(user.id);
    setIssuedCode(res.recoveryCode);
    setCopied(false);
  });

  const removeUser = (user: AdminUser) => {
    if (!window.confirm(`确定删除账号「${user.username}」及其全部图标与设置？此操作不可撤销。`)) return;
    void run(async () => {
      await authApi.deleteUser(user.id);
      await loadUsers();
    });
  };

  const copyCode = async () => {
    if (!issuedCode) return;
    try {
      await navigator.clipboard.writeText(issuedCode);
      setCopied(true);
    } catch {
      // 剪贴板不可用时保持手动复制
    }
  };

  const isAuthed = state?.authenticated ?? false;

  return (
    <Modal
      open={open}
      onClose={close}
      labelledBy="roamtab-account-title"
      panelClassName="max-h-[calc(100dvh-1.5rem)] w-full max-w-[380px] animate-pop-in overflow-y-auto overscroll-contain rounded-3xl border border-white/50 bg-white/90 p-6 text-slate-800 shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/92 dark:text-slate-100"
    >
      <div className="mb-4 flex items-start justify-between">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-500/12 text-blue-600 dark:text-blue-300">
          {isAuthed ? <UserRound size={19} strokeWidth={1.9} /> : <ShieldCheck size={19} strokeWidth={1.9} />}
        </div>
        {dismissible && (
          <button
            type="button"
            aria-label="关闭"
            onClick={close}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <h2 id="roamtab-account-title" className="text-base font-semibold">
        {isAuthed ? '账号中心' : 'RoamTab 账号'}
      </h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
        {isAuthed
          ? `已登录：${state?.user?.displayName ?? ''}（${state?.user?.username ?? ''}）${state?.user?.role === 'admin' ? ' · 管理员' : ''}`
          : '每个账号拥有独立的图标、设置与同步空间，数据保存在本地，无需云端服务。'}
      </p>

      {issuedCode && (
        <div className="mt-4 rounded-2xl border border-amber-300/60 bg-amber-50/80 p-3.5 dark:border-amber-400/30 dark:bg-amber-400/10">
          <p className="text-xs font-medium text-amber-800 dark:text-amber-200">请妥善保存恢复码（仅显示一次）</p>
          <p className="mt-1 text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-200/80">
            忘记密码时可凭「用户名 + 恢复码」自助重置，服务端不保存明文。
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-white/80 px-2.5 py-2 font-mono text-xs text-slate-800 dark:bg-slate-900/70 dark:text-slate-100">
              {issuedCode}
            </code>
            <button
              type="button"
              aria-label="复制恢复码"
              onClick={() => void copyCode()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-800 transition hover:bg-amber-500/30 dark:text-amber-200"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
          </div>
          <button type="button" onClick={() => setIssuedCode(null)} className="mt-2.5 text-xs font-medium text-amber-800 underline dark:text-amber-200">
            我已保存
          </button>
        </div>
      )}

      {notice && (
        <p className="mt-3 rounded-xl bg-emerald-500/12 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>
      )}
      {error && <p className="mt-3 text-xs text-red-500">{error}</p>}

      {isAuthed ? (
        <div className="mt-5 space-y-5">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">修改密码</p>
            <label className={labelClass}>当前密码</label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="当前密码"
              className={inputClass}
            />
            <label className={`${labelClass} mt-3`}>新密码（至少 8 位）</label>
            <input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitChangePassword(); }}
              placeholder="新密码"
              className={inputClass}
            />
            <label className={`${labelClass} mt-3`}>确认新密码</label>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitChangePassword(); }}
              placeholder="再次输入新密码"
              className={inputClass}
            />
            <button type="button" disabled={busy} onClick={() => void submitChangePassword()} className={primaryBtn}>
              保存新密码
            </button>
          </div>

          <div className="border-t border-slate-200/70 pt-4 dark:border-white/10">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">重新生成恢复码</p>
            <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">旧恢复码将立即失效，需输入当前密码验证。</p>
            <button
              type="button"
              disabled={busy || !password}
              onClick={() => void submitRecoveryCode()}
              className={`${ghostBtn} mt-3`}
            >
              <KeyRound size={13} className="mr-1.5 inline" />
              生成新的恢复码
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitLogout()}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-red-500/10 py-2 text-xs font-medium text-red-600 transition hover:bg-red-500/20 dark:text-red-300"
            >
              <LogOut size={13} />
              退出登录
            </button>
          </div>

          {state?.user?.role === 'admin' && (
            <div className="border-t border-slate-200/70 pt-4 dark:border-white/10">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">账号管理</p>
                <button
                  type="button"
                  onClick={() => { setShowCreate((v) => !v); setError(''); setNotice(''); }}
                  className="flex items-center gap-1 text-xs font-medium text-blue-600 transition hover:text-blue-500 dark:text-blue-300"
                >
                  <UserPlus size={13} />
                  {showCreate ? '取消' : '新建账号'}
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
                每个账号的图标、设置、备份与同步互相隔离；新建或重置后请把一次性恢复码交给对应成员。
              </p>

              {showCreate && (
                <div className="mt-3 rounded-2xl border border-slate-200/70 p-3 dark:border-white/10">
                  <label className={labelClass}>用户名（2–32 位字母/数字/_.-）</label>
                  <input
                    value={newUsername}
                    onChange={(e) => { setNewUsername(e.target.value); setError(''); }}
                    placeholder="例如 alice"
                    className={inputClass}
                  />
                  <label className={`${labelClass} mt-2`}>昵称（可选）</label>
                  <input
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="显示名称"
                    className={inputClass}
                  />
                  <label className={`${labelClass} mt-2`}>初始密码（至少 8 位）</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newUserPassword}
                    onChange={(e) => { setNewUserPassword(e.target.value); setError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') void submitCreateUser(); }}
                    placeholder="初始密码"
                    className={inputClass}
                  />
                  <button type="button" disabled={busy} onClick={() => void submitCreateUser()} className={primaryBtn}>
                    创建账号并生成恢复码
                  </button>
                </div>
              )}

              <ul className="mt-3 space-y-2">
                {users.map((u) => (
                  <li
                    key={u.id}
                    className="rounded-xl border border-slate-200/70 bg-white/50 px-3 py-2 dark:border-white/10 dark:bg-white/5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                          {u.displayName}
                          <span className="ml-1 font-normal text-slate-400">@{u.username}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                          {u.role === 'admin' ? '管理员' : '成员'} · {u.nodeCount} 个图标
                          {u.disabled ? ' · 已禁用' : ''}
                          {u.id === state?.user?.id ? ' · 当前' : ''}
                        </p>
                      </div>
                      {u.id !== state?.user?.id && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void toggleUserDisabled(u)}
                            className="rounded-lg px-1.5 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-black/5 hover:text-slate-800 dark:text-slate-300 dark:hover:bg-white/10"
                          >
                            {u.disabled ? '启用' : '禁用'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resetUserRecoveryCode(u)}
                            className="rounded-lg px-1.5 py-1 text-[11px] font-medium text-blue-600 transition hover:bg-blue-500/10 dark:text-blue-300"
                          >
                            恢复码
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => removeUser(u)}
                            className="rounded-lg px-1.5 py-1 text-[11px] font-medium text-red-500 transition hover:bg-red-500/10 dark:text-red-300"
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div>
          <div className="mt-4 flex gap-1 rounded-xl bg-slate-900/5 p-1 dark:bg-white/5">
            {(['login', ...(state?.allowRegistration ? (['register'] as const) : []), 'reset'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition ${
                  mode === m
                    ? 'bg-white text-blue-600 shadow-sm dark:bg-slate-700 dark:text-blue-300'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>

          {mode === 'login' && (
            <div className="mt-4">
              <label className={labelClass}>用户名</label>
              <input
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => { setUsername(e.target.value); setError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitLogin(); }}
                placeholder="用户名"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>密码</label>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitLogin(); }}
                placeholder="密码"
                className={inputClass}
              />
              <button type="button" disabled={busy} onClick={() => void submitLogin()} className={primaryBtn}>
                登录
              </button>
            </div>
          )}

          {mode === 'register' && state?.allowRegistration && (
            <div className="mt-4">
              <label className={labelClass}>用户名（2–32 位字母/数字/_.-）</label>
              <input
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => { setUsername(e.target.value); setError(''); }}
                placeholder="例如 admin"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>昵称（可选）</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="显示名称"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>密码（至少 8 位）</label>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
                placeholder="设置密码"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>确认密码</label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitRegister(); }}
                placeholder="再次输入密码"
                className={inputClass}
              />
              <button type="button" disabled={busy} onClick={() => void submitRegister()} className={primaryBtn}>
                创建账号
              </button>
            </div>
          )}

          {mode === 'reset' && (
            <div className="mt-4">
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                使用注册时保存的一次性恢复码重设密码，重置后所有设备需重新登录。
              </p>
              <label className={`${labelClass} mt-3`}>用户名</label>
              <input
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => { setUsername(e.target.value); setError(''); }}
                placeholder="用户名"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>恢复码</label>
              <input
                value={recoveryCode}
                onChange={(e) => { setRecoveryCode(e.target.value); setError(''); }}
                placeholder="注册时下发的恢复码"
                className={`${inputClass} font-mono`}
              />
              <label className={`${labelClass} mt-3`}>新密码（至少 8 位）</label>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="新密码"
                className={inputClass}
              />
              <label className={`${labelClass} mt-3`}>确认新密码</label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitReset(); }}
                placeholder="再次输入新密码"
                className={inputClass}
              />
              <button type="button" disabled={busy} onClick={() => void submitReset()} className={primaryBtn}>
                重置密码
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

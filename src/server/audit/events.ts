export const AUDIT_EVENT_LABELS = {
  user_registered: '新用户注册',
  register_existing: '重复注册',
  verify_sent: '验证邮件已发送',
  email_verified: '邮箱已验证',
  login_succeeded: '登录成功',
  login_failed: '登录失败',
  logged_out: '已退出登录',
  reset_requested: '申请重置密码',
  password_reset: '密码已重置',
  password_changed: '密码已更新',
  nickname_changed: '昵称已更新',
  rate_limited: '触发频率限制',
  admin_granted: '管理员角色已设置',
} as const;
export type AuditEvent = keyof typeof AUDIT_EVENT_LABELS;

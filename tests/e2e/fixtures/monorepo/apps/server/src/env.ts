// Server-only environment & secrets; must never appear in the web bundle.
export const SERVER_ENV = {
  SECRET_SIGNING_KEY: 'acme-super-secret-server-only-token',
  MEMBER_TOKEN: 'member-token',
  ADMIN_TOKEN: 'admin-token',
} as const;

// Plain HTTP is allowed only for explicitly configured private/loopback origins.
// HTTPS and all other origins keep production transport protections.
export function isAllowedHttpRequest(request: Request) {
  const url = new URL(request.url);
  const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || url.protocol.replace(':', '');
  if (protocol !== 'http') return false;
  const host = request.headers.get('host') || url.host;
  const origin = new URL(`http://${host}`).origin;
  return (process.env.ASSETS_HTTP_ORIGINS || '').split(',').some(value => {
    try {
      const allowed = new URL(value.trim());
      const parts = allowed.hostname.split('.').map(Number);
      const privateIp = parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) &&
        (parts[0] === 10 || parts[0] === 127 || (parts[0] === 192 && parts[1] === 168) ||
          (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31));
      return allowed.protocol === 'http:' && (privateIp || allowed.hostname === 'localhost' || allowed.hostname === '[::1]') &&
        allowed.origin === origin;
    } catch { return false; }
  });
}

export function useSecureCookies(request: Request) {
  return process.env.NODE_ENV === 'production' && !isAllowedHttpRequest(request);
}

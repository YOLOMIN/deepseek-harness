/** Validate the stable external Gateway authentication contract. */
export function authorizeGatewayRequest(
  headers: { readonly authorization?: string },
  tokens: readonly string[],
): { readonly ok: true } | { readonly ok: false; readonly status: 401 } {
  const value = headers.authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) {
    return { ok: false, status: 401 };
  }
  const token = value.slice('Bearer '.length);
  return token !== '' && tokens.includes(token) ? { ok: true } : { ok: false, status: 401 };
}

/** Accept a plaintext platform account without allowing header injection. */
export function validateExternalUser(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '' || value.length > 512
    || /[\u0000-\u001f\u007f]/u.test(value)) {
    return undefined;
  }
  return value;
}

/** Extract the plaintext platform account from a decoded request body. */
export function externalUserFromBody(body: Record<string, unknown>): string | undefined {
  return validateExternalUser(body.user);
}

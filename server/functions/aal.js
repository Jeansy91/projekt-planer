/**
 * Check if the user's session meets AAL requirements.
 * If the user has verified MFA factors, their JWT must have aal=aal2.
 * Returns null, or the response that refuses the request.
 */
export const checkAal = async (c, userJwt, userId, auth) => {
  const response = await auth.listFactors(userId);
  // Fail closed: without the factor list the MFA state is unknown
  if (!response.ok) return c.json({ error: 'MFA check failed' }, 503);
  const factors = await response.json();
  const hasVerifiedTotp = Array.isArray(factors)
    && factors.some((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (!hasVerifiedTotp) return null;
  // Decode JWT to check AAL claim (JWT is base64url encoded)
  try {
    const payload = JSON.parse(atob(userJwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.aal === 'aal2' ? null : c.json({ error: 'MFA verification required' }, 403);
  } catch {
    return c.json({ error: 'Invalid token' }, 401);
  }
};

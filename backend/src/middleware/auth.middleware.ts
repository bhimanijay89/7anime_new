import { Request, Response, NextFunction } from 'express';
import { User } from '@supabase/supabase-js';
import { supabaseService } from '../services/supabase/supabase.service.js';

export interface AuthenticatedRequest extends Request {
  user?: User;
  accessToken?: string;
}

export function extractCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers?.cookie;
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map(c => c.trim());
  const prefix = `${name}=`;
  const match = cookies.find(c => c.startsWith(prefix));
  if (!match) return null;
  const rawValue = match.slice(prefix.length).trim();
  try {
    return decodeURIComponent(rawValue);
  } catch {
    return rawValue;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  // Also check cookie if provided (e.g., sevenanime_token, sb-access-token)
  return extractCookie(req, 'sevenanime_token') || extractCookie(req, 'sb-access-token');
}

/**
 * Confirms that the verified Supabase user holds a confirmed email identity.
 * Verified OAuth identities (e.g. Google/Discord) carry email_confirmed_at or email_verified=true.
 */
export function isUserEmailVerified(user: User): boolean {
  if (user.email_confirmed_at || (user as { confirmed_at?: string | null }).confirmed_at) {
    return true;
  }
  const provider = String(user.app_metadata?.provider || '').toLowerCase();
  if (
    (provider === 'google' || provider === 'discord') &&
    user.user_metadata?.email_verified === true
  ) {
    return true;
  }
  return false;
}

/**
 * Strict authentication middleware: requires a valid Supabase JWT session
 * with a verified email identity.
 */
export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized',
      message: 'Authentication token missing from Authorization header.',
    });
  }

  const user = await supabaseService.verifyUserToken(token);
  if (!user) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized',
      message: 'Invalid, revoked or expired session token.',
    });
  }

  if (!isUserEmailVerified(user)) {
    return res.status(403).json({
      success: false,
      error: 'EmailNotVerified',
      message: 'Email verification is required before accessing protected resources.',
    });
  }

  req.user = user;
  req.accessToken = token;
  next();
}

/**
 * Optional authentication middleware: attaches user if token is present and verified, else allows guests.
 */
export async function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);

  if (token) {
    const user = await supabaseService.verifyUserToken(token);
    if (user && isUserEmailVerified(user)) {
      req.user = user;
      req.accessToken = token;
    }
  }

  next();
}

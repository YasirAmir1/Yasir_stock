import { addDoc, collection } from 'firebase/firestore';
import { db } from '../lib/firebase';

export type SecurityAuditAction =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGIN_RATE_LIMITED'
  | 'LOGOUT'
  | 'ADMIN_UNLOCK_SUCCESS'
  | 'ADMIN_UNLOCK_FAILED'
  | 'ACCOUNT_CREATED'
  | 'ACCOUNT_UPDATED'
  | 'ACCOUNT_PASSWORD_CHANGED'
  | 'ACCOUNT_DELETED'
  | 'ACCOUNT_RESET'
  | 'ACCOUNT_IDENTITY_UPDATED'
  | 'INVOICE_DELETED'
  | 'DATA_EXPORTED';

export interface SecurityAuditEntry {
  action: SecurityAuditAction;
  actorUsername: string;
  actorName?: string;
  actorRole?: string;
  target?: string;
  outcome: 'success' | 'failure' | 'blocked';
  details?: string;
  timestamp: number;
  isoTime: string;
}

const MAX_FIELD_LEN = 240;

const sanitizeText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, MAX_FIELD_LEN);
};

/**
 * Writes an append-only security audit event to Firestore `security_audit_logs`.
 * Never pass passwords, password hashes, tokens, or raw API keys into this function.
 */
export const logSecurityEvent = (event: {
  action: SecurityAuditAction;
  actorUsername?: string;
  actorName?: string;
  actorRole?: string;
  target?: string;
  outcome: 'success' | 'failure' | 'blocked';
  details?: string;
}): void => {
  const now = Date.now();
  const payload: SecurityAuditEntry = {
    action: event.action,
    actorUsername: sanitizeText(event.actorUsername || 'unknown'),
    ...(event.actorName ? { actorName: sanitizeText(event.actorName) } : {}),
    ...(event.actorRole ? { actorRole: sanitizeText(event.actorRole) } : {}),
    ...(event.target ? { target: sanitizeText(event.target) } : {}),
    outcome: event.outcome,
    ...(event.details ? { details: sanitizeText(event.details) } : {}),
    timestamp: now,
    isoTime: new Date(now).toISOString(),
  };

  // Non-blocking append-only write; never break primary user flows on audit write issues
  addDoc(collection(db, 'security_audit_logs'), payload).catch(() => {});
};

import { AsyncLocalStorage } from 'async_hooks';
import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { SESSION_USER_AGENT_MAX } from './auth/deviceLabel.js';

/**
 * v10.2.35: the resubmission key of a payroll or piecework request, set by the `idempotency` middleware once the key is
 * taken. Their writes complete it inside their own transaction (`idempotentTransaction`), and `completedInTx` is set once
 * that transaction has committed. 10.3: the key of every scope.
 */
export interface RequestIdempotencyKey {
  key: string;
  scope: string;
  userId: number | null;
  completedInTx: boolean;
  /** an `idempotentTransaction` of this request has started; a request completes its key from one transaction only */
  claimed?: boolean;
}

/** Where a request came from; `ip` is Express's own (`TRUST_PROXY`), never a raw client header */
export interface RequestClient {
  ip: string;
  userAgent: string;
}

export interface RequestContextStore {
  requestId: string;
  correlationId: string;
  userId?: number;
  username?: string;
  /** v12: the role of the signed-in user, and the reason given for writing in the locked period of the accounts */
  role?: string;
  lockedPeriodReason?: string;
  /** set by a preview route, which writes nothing: a locked day is shown to a user who may write there, and asks its reason on saving */
  previewOnly?: boolean;
  /** the method and path of the request, without its query */
  route?: string;
  entityId?: string;
  workflowId?: string;
  transactionId?: string;
  action?: string;
  idempotency?: RequestIdempotencyKey;
  /** the address and browser of the request, kept with every audit row it writes; none for background work and for site buyers */
  client?: RequestClient;
  startTime: number;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextStore>();

export function getRequestContext(): RequestContextStore | undefined {
  return requestContextStorage.getStore();
}

export function updateRequestContext(updates: Partial<RequestContextStore>): void {
  const store = requestContextStorage.getStore();
  if (store) {
    Object.assign(store, updates);
  }
}

/** The address and browser of a request, or undefined when it names neither (a call made by code, not by a browser) */
export function requestClientOf(req: { ip?: string; socket?: { remoteAddress?: string }; headers?: Record<string, unknown> } | null | undefined): RequestClient | undefined {
  const ip = req?.ip || req?.socket?.remoteAddress || '';
  const userAgent = String(req?.headers?.['user-agent'] ?? '').slice(0, SESSION_USER_AGENT_MAX);
  return ip || userAgent ? { ip, userAgent } : undefined;
}

/** Runs work done for someone else (a replayed event) under the same trace, without the device of the request that started it */
export function withoutRequestClient<T>(work: () => T): T {
  const context = getRequestContext();
  return context?.client ? requestContextStorage.run({ ...context, client: undefined }, work) : work();
}

export const CLIENT_TRACE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function acceptedTraceId(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && CLIENT_TRACE_ID_PATTERN.test(value) ? value : undefined;
}

export const requestContextMiddleware = (req: Request, res: Response, next: NextFunction) => {
  // v9.0.147 (TD-602): a client-sent id is used only when it matches the trace id pattern; otherwise a new one
  // is issued, so support never searches the logs for an id the client chose or padded to thousands of characters
  const headerReqId = acceptedTraceId(req.headers['x-request-id']);
  const headerCorrId = acceptedTraceId(req.headers['x-correlation-id']);

  const requestId = headerReqId || `req_${uuidv4().substring(0, 12)}`;
  const correlationId = headerCorrId || headerReqId || `corr_${uuidv4().substring(0, 12)}`;

  // Attach to Express req object as well
  (req as any).requestId = requestId;
  (req as any).correlationId = correlationId;

  // Set response headers for client tracing
  res.setHeader('X-Request-ID', requestId);
  res.setHeader('X-Correlation-ID', correlationId);

  const store: RequestContextStore = {
    requestId,
    correlationId,
    userId: (req as any).user?.id,
    username: (req as any).user?.username,
    route: `${req.method} ${(req.originalUrl || '').split('?')[0]}`,
    client: requestClientOf(req),
    startTime: Date.now()
  };

  requestContextStorage.run(store, () => {
    next();
  });
};

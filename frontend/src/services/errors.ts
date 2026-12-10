import type { PipelineTrace } from '../types/api';

export type ApiErrorCode =
  | 'unauthenticated'
  | 'not_provisioned'
  | 'forbidden'
  | 'not_eligible'
  | 'session_not_found'
  | 'session_inactive'
  | 'invalid_choice'
  | 'duplicate_vote'
  | 'crypto_failure'
  | 'results_not_available'
  | 'invalid_transition'
  | 'invalid_token'
  | 'not_found';

/** Mirrors the backend's HTTP errors (docs/MASTER_PLAN.md §8.3): status code + `detail` message. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode,
    message: string,
    /** For crypto failures: how far the pipeline got (lets the UI show where BB84 aborted). */
    public trace?: PipelineTrace,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

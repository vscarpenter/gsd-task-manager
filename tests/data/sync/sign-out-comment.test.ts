import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SIGN_OUT_SOURCE = 'lib/sync/sign-out-everywhere.ts';
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const HOSTED_SUPPORT_CLAIM =
  /hosted service|api\.vinny\.io|since \d{4}-\d{2}-\d{2}|answered 404 on/i;

/** The file-level comment that describes signOutEverywhere, not later function docs. */
export function signOutFileComment(source: string): string {
  const match = /^\/\*\*[\s\S]*?\*\//.exec(source);
  if (!match) {
    throw new Error(`${SIGN_OUT_SOURCE} must start with a file comment`);
  }
  return match[0];
}

/** Dated hosted-support claims belong in operator docs, not this code comment. */
export function hostedSupportDrift(comment: string): string[] {
  const problems: string[] = [];
  if (ISO_DATE.test(comment)) problems.push('dated hosted-support claim');
  if (HOSTED_SUPPORT_CLAIM.test(comment)) problems.push('hosted-support claim');
  if (!/404/.test(comment) || !/this device still signs out/.test(comment)) {
    problems.push('missing 404 fallback');
  }
  return problems;
}

const PRE_858_COMMENT = `/**
 * "Sign out of all devices" (SEC-002).
 *
 * PocketBase auth tokens are stateless, so the server can only end a user's
 * sessions by rotating their token key, which ends every session at once. The
 * self-host image serves that route from \`docker/pb_hooks/session_revoke.pb.js\`.
 * The hosted service loads some of the repo's hooks, but not this one (it
 * answered 404 on 2026-11-12), so this device still signs out and the caller
 * says the other sessions are untouched.
 */`;

const POST_858_COMMENT = `/**
 * "Sign out of all devices" (SEC-002).
 *
 * PocketBase auth tokens are stateless, so the server can only end a user's
 * sessions by rotating their token key, which ends every session at once. The
 * route is \`docker/pb_hooks/session_revoke.pb.js\`, in the self-host image and,
 * since 2026-12-29, on the hosted service. A server without it answers 404, so
 * this device still signs out and the caller says the other sessions are
 * untouched.
 */`;

describe('sign-out-everywhere file comment', () => {
  it('explains the 404 fallback instead of a dated hosted-support claim', () => {
    const comment = signOutFileComment(readFileSync(SIGN_OUT_SOURCE, 'utf8'));

    expect(hostedSupportDrift(comment)).toEqual([]);
  });

  it('fails on the hosted-support wording from before and after #858', () => {
    expect(hostedSupportDrift(signOutFileComment(PRE_858_COMMENT))).not.toEqual([]);
    expect(hostedSupportDrift(signOutFileComment(POST_858_COMMENT))).not.toEqual([]);
  });
});

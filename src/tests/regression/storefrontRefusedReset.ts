interface Answer { status: number; body: { details?: { field?: unknown } } }
type Send = (url: string, body: Record<string, unknown>) => PromiseLike<Answer>;

/**
 * A forgotten password: sends `weak` with a proof just given by a code. It is refused with its field, before the proof is
 * used up; the same proof comes back for the password that is then taken.
 */
export async function proofAfterRefusedReset(send: Send, wrong: string[], who: { email: string } | { phone: string }, proof: string, weak: string): Promise<string> {
  const refused = await send('/api/storefront/v1/auth/reset-password', { ...who, ['email' in who ? 'emailProof' : 'phoneProof']: proof, password: weak });
  if (refused.status !== 422 || refused.body.details?.field !== 'password') wrong.push(`a reset with «${weak}»: ${refused.status} ${JSON.stringify(refused.body)}`);
  return proof;
}

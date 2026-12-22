import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { SecondStepSetup, SecondStepView } from '../../lib/auth/secondStep';

/** The second sign-in step of the signed-in user (`userId` null) or, on the users page, of another user (`users.manage`) */
const stepKey = (userId: number | null) => ['second-step', userId ?? 'mine'] as const;

export function useSecondStepQuery(userId: number | null) {
  return useQuery<SecondStepView>({
    queryKey: stepKey(userId),
    queryFn: () => fetchJson(userId === null ? '/auth/second-step' : `/users/${userId}/second-step`),
    staleTime: 0,
  });
}

/** Without a network a form fails at once: a code or a password that waits to be sent later is of no use */
const AT_ONCE = { networkMode: 'always' } as const;

/** The key is kept by the open form alone, never in the query cache */
export function useStartSecondStepMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: (password: string): Promise<SecondStepSetup> => fetchJson('/auth/second-step/start', { method: 'POST', body: JSON.stringify({ password }) }),
    gcTime: 0,
    // turned on in another tab meanwhile: the form shows it; the caller tells the error
    onError: () => { void queryClient.invalidateQueries({ queryKey: stepKey(null) }); },
  });
}

function useStepChange<Input>(userId: number | null, send: (input: Input) => Promise<SecondStepView>) {
  const queryClient = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: send,
    onSuccess: (view) => { queryClient.setQueryData(stepKey(userId), view); },
    onError: () => { void queryClient.invalidateQueries({ queryKey: stepKey(userId) }); },
  });
}

export const useConfirmSecondStepMutation = () => useStepChange(null, (code: string) =>
  fetchJson('/auth/second-step/confirm', { method: 'POST', body: JSON.stringify({ code }) }));

export const useTurnOffSecondStepMutation = () => useStepChange(null, (input: { password: string; code: string }) =>
  fetchJson('/auth/second-step/turn-off', { method: 'POST', body: JSON.stringify(input) }));

export const useTurnOffManagedSecondStepMutation = (userId: number) => useStepChange(userId, (_: void) =>
  fetchJson(`/users/${userId}/second-step/turn-off`, { method: 'POST', body: JSON.stringify({}) }));

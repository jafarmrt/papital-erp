import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { ReviewAdminList, ReviewAdminRow, ReviewDecisionInput, ReviewReplyInput, ReviewStatus } from '../../lib/storefront/storefrontReviewContracts';
import { STOREFRONT_KEY } from './useStorefrontQueries';

/** v12 phase 12e: «نظرهای خریداران» of the sidebar's «فروشگاه سایت» */
export const REVIEWS_KEY = [...STOREFRONT_KEY, 'reviews'] as const;

/** A page of one status (or of all), or the one review `review` names */
export function useReviewListQuery(page: number, status: ReviewStatus | null, review: number | null) {
  const query = review ? `review=${review}` : `page=${page}${status ? `&status=${status}` : ''}`;
  return useQuery<ReviewAdminList>({
    queryKey: [...REVIEWS_KEY, 'list', page, status, review],
    queryFn: async () => (await fetchJson(`/storefront/reviews?${query}`)) as ReviewAdminList,
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
}

/** «پذیرفتن» or «رد», under the review's version */
export function useReviewDecisionMutation(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ReviewDecisionInput) => ((await fetchJson(`/storefront/reviews/${id}/status`, { method: 'PUT', body: JSON.stringify(input) })) as { data: ReviewAdminRow }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: REVIEWS_KEY }); },
  });
}

/** «پاسخ پاپیتال» ('' removes it), under the review's version */
export function useReviewReplyMutation(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ReviewReplyInput) => ((await fetchJson(`/storefront/reviews/${id}/reply`, { method: 'PUT', body: JSON.stringify(input) })) as { data: ReviewAdminRow }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: REVIEWS_KEY }); },
  });
}

/** «نظر خریداران روی سایت باشد», sent the state it should take */
export function useReviewsOnSiteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) => ((await fetchJson('/storefront/reviews/site', { method: 'PUT', body: JSON.stringify({ enabled }) })) as { data: { enabled: boolean } }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: REVIEWS_KEY }); },
  });
}

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { toast } from 'react-hot-toast';
import { QUERY_KEYS, settingsKeys } from '../../lib/queryKeys';
import { invalidatePreset, invalidateDomain } from '../../lib/queryInvalidation';
import { Category } from '../../types';
import type { CategoryRenameResult } from '../../lib/items/categoryRename';
import { READ_ON_EVERY_OPENING } from './readOnEveryOpening';
import { STOREFRONT_KEY } from './useStorefrontQueries';
import { isRecordConflict } from '../../lib/recordVersion';

export interface SettingItem {
  key: string;
  value: string;
}

export interface WarehouseItem {
  id: number;
  /** in the full list of the settings; a pick list carries none */
  version?: number;
  name: string;
  code: string;
  is_active?: number;
  /** v9.0.112 (TD-490): فهرست سرور ستون Drizzle را با نام camelCase می‌فرستد */
  isActive?: number;
}

/**
 * `readOnEveryOpening`: a screen that read the settings each time it opened (10.3, ARCH review finding 3, part 15);
 * `enabled`: false while a view that stays mounted shows nothing, or a window that stays mounted is closed
 */
interface SettingsReadOptions { readOnEveryOpening?: boolean; enabled?: boolean }
const readOptionsOf = (options: SettingsReadOptions) => ({
  enabled: options.enabled ?? true,
  ...(options.readOnEveryOpening ? READ_ON_EVERY_OPENING : {}),
});

/**
 * Hook to query all system settings with React Query
 */
export function useSettingsQuery(options: SettingsReadOptions = {}) {
  return useQuery<SettingItem[]>({
    queryKey: settingsKeys.all,
    queryFn: async () => {
      const res = await fetchJson('/settings');
      return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: true,
    ...readOptionsOf(options),
  });
}

/** the company name, logo and currency anyone may read (`GET /public-settings`), with the setting rows they come from */
export interface PublicSettings { companyName?: string; companyLogo?: string; currency?: string; settings?: SettingItem[] }

/** 10.3 (part 15): the public settings, under `settings`, so a settings save refreshes them too */
export function usePublicSettingsQuery(options: SettingsReadOptions = {}) {
  return useQuery({
    queryKey: [...settingsKeys.all, 'public'],
    queryFn: async ({ signal }) => (await fetchJson<PublicSettings | null>('/public-settings', { signal })) ?? null,
    ...readOptionsOf(options),
  });
}

/**
 * Hook to query all categories with React Query
 */
export function useCategoriesQuery(type?: string, options: { readOnEveryOpening?: boolean } = {}) {
  return useQuery<Category[]>({
    queryKey: QUERY_KEYS.categories.list(type),
    queryFn: async () => {
      const res = await fetchJson('/categories');
      const data: Category[] = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
      if (type && type !== 'all') {
        return data.filter((c: any) => c.type === type);
      }
      return data;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    // 10.3 (part 16): the gallery reads them again on each visit
    ...(options.readOnEveryOpening ? READ_ON_EVERY_OPENING : {}),
  });
}

/**
 * Hook to query all warehouses with React Query
 */
/**
 * 10.3 (ARCH review finding 3): a window that read the warehouses each time it opened passes `readOnEveryOpening` (the
 * opening read options: read again on each opening, one request whose failure shows at once, offline included);
 * `enabled` keeps a closed window from reading
 */
export function useWarehousesQuery({ enabled = true, readOnEveryOpening = false }: { enabled?: boolean; readOnEveryOpening?: boolean } = {}) {
  return useQuery<WarehouseItem[]>({
    queryKey: QUERY_KEYS.warehouses.list(),
    // سیگنال React Query: با بسته شدن صفحه، درخواست در حال اجرا لغو می‌شود
    queryFn: async ({ signal }) => {
      const res = await fetchJson('/warehouses', { signal });
      return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    ...(readOnEveryOpening ? READ_ON_EVERY_OPENING : {}),
    enabled,
  });
}

/**
 * v9.0.112 (TD-490): انبارهای غیرفعال برای فعال‌سازی دوباره در «مدیریت انبارها» (فقط مدیر سیستم)
 */
export function useInactiveWarehousesQuery(enabled: boolean) {
  return useQuery<WarehouseItem[]>({
    queryKey: QUERY_KEYS.warehouses.inactive(),
    queryFn: async ({ signal }) => {
      const res = await fetchJson('/warehouses?includeInactive=1', { signal });
      const rows: WarehouseItem[] = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
      return rows.filter(w => Number(w.isActive ?? w.is_active) === 0);
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useReactivateWarehouseMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: number) => fetchJson(`/warehouses/${id}/reactivate`, { method: 'POST' }),
    onSuccess: () => {
      void invalidateDomain(queryClient, 'warehouses');
      toast.success('انبار دوباره فعال شد');
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error && err.message ? err.message : 'فعال‌سازی دوباره انبار انجام نشد');
    },
  });
}

/**
 * Hook to update system settings
 */
export function useSaveSettingsMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: { settings: { key: string; value: string }[] } | Record<string, string>) => {
      return fetchJson('/settings', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      void invalidatePreset(queryClient, 'settingsChange');
      void queryClient.invalidateQueries({ queryKey: settingsKeys.all });
      toast.success('تنظیمات با موفقیت ذخیره شدند');
    },
    onError: (err: any) => {
      toast.error(err?.message || 'خطا در ذخیره تنظیمات');
    },
  });
}

/**
 * Category Mutations
 */
export function useSaveCategoryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, data }: { id?: number | null; data: any }) => {
      if (id) {
        return fetchJson(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) });
      }
      return fetchJson('/categories', { method: 'POST', body: JSON.stringify(data) });
    },
    onSuccess: (saved: { data?: CategoryRenameResult } | undefined) => {
      void invalidateDomain(queryClient, 'categories');
      void invalidateDomain(queryClient, 'items');
      // v12 (package 6): a rename takes the site's sales, menus and redirects along, so their open lists are read again
      if (saved?.data?.site) void queryClient.invalidateQueries({ queryKey: STOREFRONT_KEY });
      toast.success('دسته‌بندی با موفقیت ذخیره شد');
    },
    onError: (err: any) => {
      if (isRecordConflict(err)) void invalidateDomain(queryClient, 'categories');
      toast.error(err?.message || 'خطا در ذخیره دسته‌بندی');
    },
  });
}

export function useDeleteCategoryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: number) => {
      return fetchJson(`/categories/${id}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      void invalidateDomain(queryClient, 'categories');
      void invalidateDomain(queryClient, 'items');
      toast.success('دسته‌بندی با موفقیت حذف شد');
    },
    onError: (err: any) => {
      toast.error(err?.message || 'خطا در حذف دسته‌بندی');
    },
  });
}

export function useResetDefaultCategoriesMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      return fetchJson('/categories/reset-defaults', { method: 'POST' });
    },
    onSuccess: () => {
      void invalidateDomain(queryClient, 'categories');
      void invalidateDomain(queryClient, 'items');
      toast.success('دسته‌بندی‌های پیش‌فرض با موفقیت به‌روزرسانی و همگام شدند.');
    },
    onError: (err: any) => {
      toast.error(err?.message || 'خطا در بازنشانی دسته‌بندی‌ها');
    },
  });
}

/**
 * Warehouse Mutations
 */
export function useSaveWarehouseMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, data }: { id?: number | null; data: any }) => {
      if (id) {
        return fetchJson(`/warehouses/${id}`, { method: 'PUT', body: JSON.stringify({ name: data.name, version: data.version }) });
      }
      return fetchJson('/warehouses', { method: 'POST', body: JSON.stringify(data) });
    },
    onSuccess: () => {
      void invalidateDomain(queryClient, 'warehouses');
      toast.success('اطلاعات انبار با موفقیت ذخیره شد');
    },
    onError: (err: any) => {
      if (isRecordConflict(err)) void invalidateDomain(queryClient, 'warehouses');
      toast.error(err?.message || 'خطا در ثبت انبار');
    },
  });
}

export function useDeleteWarehouseMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: number) => {
      return fetchJson(`/warehouses/${id}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      void invalidateDomain(queryClient, 'warehouses');
      toast.success('انبار با موفقیت غیرفعال گردید');
    },
    onError: (err: any) => {
      toast.error(err?.message || 'خطا در حذف انبار');
    },
  });
}

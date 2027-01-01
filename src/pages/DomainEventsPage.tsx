import { Zap } from 'lucide-react';
import { DomainEventsTab } from '../components/settings/DomainEventsTab';
import { PageHeader } from '../components/common/PageHeader';

/**
 * v9.0.435 (TD-722، B15-20): صفحه رویدادها را همان مجوز مسیر و API (`events.view`، `PAGE_ACCESS['/domain-events']`) باز
 * می‌کند و دکمه‌های تغییر فقط برای دارنده `events.manage` نشان داده می‌شوند؛ پیش‌تر صفحه با کد نقش (`admin` / `manager`)
 * گارد شده بود، پس دارنده `events.view` با نقش دیگر فهرست و مسیر را می‌دید و پیام «عدم دسترسی» می‌گرفت.
 */
export default function DomainEventsPage() {
  return (
    <div className="space-y-4 font-farsi text-right">
      <PageHeader icon={Zap} title="رویدادها و خودکارسازی سازمانی"
        description="مدیریت رویدادهای سامانه، قاعده‌های واکنش خودکار، صف خطا، بازپخش رویدادها و وب‌هوک‌ها" />

      <DomainEventsTab />
    </div>
  );
}

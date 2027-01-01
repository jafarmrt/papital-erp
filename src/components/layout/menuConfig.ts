import { ComponentType } from 'react';
import {
  LayoutDashboard,
  Package,
  Warehouse,
  FileOutput,
  FileInput,
  History,
  Users,
  Settings,
  ClipboardList,
  Inbox, Megaphone, Star,
  Image,
  DollarSign,
  UsersRound,
  ShieldAlert,
  Layers,
  AlertTriangle,
  CalendarCheck,
  Wallet,
  Target,
  CheckSquare,
  ShoppingBag,
  Handshake,
  Landmark,
  FileText,
  Newspaper,
  LayoutGrid,
  Building2,
  CreditCard,
  BarChart3,
  Lock,
  Workflow,
  Zap,
  Compass,
  Calculator,
  Images,
  Hammer,
  ClipboardCheck,
  Store,
  SlidersHorizontal,
  PanelTop,
  Factory,
  BadgePercent
} from 'lucide-react';
import { User } from '../../types';
import { canOpenPage } from '../../lib/permissions/pageAccess';

export interface MenuItem {
  name: string;
  path: string;
  icon: ComponentType<{ className?: string; size?: number }>;
  visible: boolean;
}

export interface MenuGroup {
  id: string;
  title: string;
  groupIcon: ComponentType<{ className?: string; size?: number }>;
  items: MenuItem[];
}

export function getMenuGroups(
  user?: User | null,
  userPermissions?: { permissions?: string[]; isAdmin?: boolean; roleName?: string } | null
): MenuGroup[] {
  // v9.0.131 (TD-668، ت۲ بسته ۱۶): دید هر پیوند همان دسترسی صفحه در جدول یکتای pageAccess است (همان مسیر و API صفحه)
  const viewer = { permissions: userPermissions?.permissions, isAdmin: userPermissions?.isAdmin, role: user?.role };
  const open = (path: string) => canOpenPage(path, viewer);

  return [
    {
      id: 'main',
      title: 'اصلی',
      groupIcon: Compass,
      items: [
        { name: 'پیشخوان', path: '/', icon: LayoutDashboard, visible: open('/') },
        { name: 'کارتابل تاییدات و گردش کار', path: '/approval-inbox', icon: CheckSquare, visible: open('/approval-inbox') },
      ]
    },
    {
      id: 'inventory',
      title: 'انبار',
      groupIcon: Package,
      items: [
        // V10-5.0: محتوای فعلی داشبورد BI انبار؛ داشبورد سراسری آینده در «/» جای می‌گیرد
        { name: 'وضعیت انبار', path: '/inventory-status', icon: Warehouse, visible: open('/inventory-status') },
        { name: 'محصولات و مواد اولیه', path: '/products', icon: Package, visible: open('/products') },
        { name: 'ورود و خروج انبار', path: '/receipts', icon: FileInput, visible: open('/receipts') },
        { name: 'تأیید مواد اولیه جدید', path: '/pending-materials', icon: CheckSquare, visible: open('/pending-materials') },
        { name: 'کدهای ترنسفر', path: '/transfers', icon: Layers, visible: open('/transfers') },
        { name: 'هشدار نقطه سفارش', path: '/reorder-alerts', icon: AlertTriangle, visible: open('/reorder-alerts') },
        { name: 'قیمت‌گذاری اقلام', path: '/pricing', icon: DollarSign, visible: open('/pricing') },
        { name: 'گالری تصویری', path: '/gallery', icon: Image, visible: open('/gallery') },
        { name: 'کتابخانه تصاویر و فیلم‌ها', path: '/media-library', icon: Images, visible: open('/media-library') },
        { name: 'انبارگردانی دوره‌ای', path: '/audit', icon: ClipboardList, visible: open('/audit') },
      ]
    },
    {
      id: 'crm',
      title: 'فروش و مشتریان',
      groupIcon: Target,
      items: [
        { name: 'ارتباط با مشتری و فروش', path: '/crm', icon: Target, visible: open('/crm') },
        { name: 'طرفین حساب', path: '/customers', icon: UsersRound, visible: open('/customers') },
        { name: 'صدور فاکتور و پیش‌فاکتور', path: '/invoices/create', icon: FileOutput, visible: open('/invoices/create') },
      ]
    },
    {
      // v12 phase 9a (start plan §6, decision 1): the new site's own section; a colleague sees the links their keys open
      id: 'site',
      title: 'فروشگاه سایت',
      groupIcon: Store,
      items: [
        { name: 'سفارش‌های سایت', path: '/site-orders', icon: ShoppingBag, visible: open('/site-orders') },
        { name: 'خریداران سایت', path: '/site-buyers', icon: Handshake, visible: open('/site-buyers') },
        { name: 'کالاها و تنظیمات سایت', path: '/site-settings', icon: SlidersHorizontal, visible: open('/site-settings') },
        { name: 'فهرست‌های سایت', path: '/site-menus', icon: PanelTop, visible: open('/site-menus') },
        { name: 'صفحه‌های سایت', path: '/site-pages', icon: FileText, visible: open('/site-pages') },
        { name: 'خبرهای سایت', path: '/site-news', icon: Newspaper, visible: open('/site-news') },
        { name: 'کالکشن‌های سایت', path: '/site-collections', icon: LayoutGrid, visible: open('/site-collections') },
        { name: 'فرم‌های سایت', path: '/site-forms', icon: ClipboardList, visible: open('/site-forms') },
        { name: 'پیام‌های سایت', path: '/site-messages', icon: Inbox, visible: open('/site-messages') },
        { name: 'نظرهای خریداران', path: '/site-reviews', icon: Star, visible: open('/site-reviews') },
        { name: 'اعلان‌های سایت', path: '/site-notices', icon: Megaphone, visible: open('/site-notices') },
      ]
    },
    {
      id: 'production',
      title: 'برنامه‌ریزی و کنترل تولید',
      groupIcon: Layers,
      items: [
        { name: 'کنترل پروژه‌های تولید', path: '/projects', icon: Layers, visible: open('/projects') },
        // v10.1.40 (N-01): کارتابل کارگاه برای همکار و بررسی گزارش‌های پایان کار برای مسئول پروژه
        { name: 'کارتابل کارگاه', path: '/workshop', icon: Hammer, visible: open('/workshop') },
        { name: 'بررسی گزارش‌های کار', path: '/workshop/review', icon: ClipboardCheck, visible: open('/workshop/review') },
      ]
    },
    {
      id: 'procurement',
      title: 'خرید و تدارکات',
      groupIcon: ShoppingBag,
      items: [
        { name: 'میز کار تدارکات و خرید', path: '/procurement', icon: ShoppingBag, visible: open('/procurement') },
      ]
    },
    {
      id: 'hr',
      title: 'منابع انسانی و پرسنل',
      groupIcon: Users,
      items: [
        { name: 'مشخصات پرسنل', path: '/personnel', icon: Users, visible: open('/personnel') },
        // V10-5.4: گزارش کار روزانه به گروه HR منتقل شد
        { name: 'گزارش کار روزانه', path: '/daily-logs', icon: CalendarCheck, visible: open('/daily-logs') },
        { name: 'حقوق و دستمزد', path: '/piecework', icon: Calculator, visible: open('/piecework') },
        { name: 'پورسانت فروش', path: '/sales-commission', icon: BadgePercent, visible: open('/sales-commission') },
        // فیش‌های حقوقی من: برای تمام کاربران لاگین‌شده (پرسنلی که کاربر سیستم هستند)
        { name: 'فیش‌های حقوقی من', path: '/my-payslips', icon: Wallet, visible: open('/my-payslips') },
      ]
    },
    {
      id: 'reports',
      title: 'گزارش‌ها و نظارت',
      groupIcon: History,
      items: [
        { name: 'گزارش‌های مدیریتی', path: '/management-reports', icon: BarChart3, visible: open('/management-reports') },
        { name: 'گزارش اقلام رزروی', path: '/reserved-items', icon: Lock, visible: open('/reserved-items') },
        { name: 'گزارش تراکنش‌ها', path: '/transactions', icon: History, visible: open('/transactions') },
      ]
    },
    {
      id: 'accounting',
      title: 'مالی و حسابداری',
      groupIcon: Landmark,
      items: [
        { name: 'پیشخوان مالی', path: '/accounting/dashboard', icon: LayoutDashboard, visible: open('/accounting/dashboard') },
        { name: 'مرور حساب‌ها (درخت و کاردکس)', path: '/accounting/explorer', icon: Layers, visible: open('/accounting/explorer') },
        { name: 'اسناد حسابداری', path: '/accounting/vouchers', icon: FileText, visible: open('/accounting/vouchers') },
        { name: 'خزانه‌داری و حساب‌های بانکی', path: '/accounting/treasury', icon: Building2, visible: open('/accounting/treasury') },
        { name: 'فهرست اسناد و فاکتورها', path: '/invoices', icon: ClipboardList, visible: open('/invoices') },
        { name: 'مدیریت چک‌های صیادی', path: '/accounting/cheques', icon: CreditCard, visible: open('/accounting/cheques') },
        { name: 'دارایی‌های ثابت', path: '/accounting/fixed-assets', icon: Factory, visible: open('/accounting/fixed-assets') },
        { name: 'صورت‌ها و گزارش‌های مالی', path: '/accounting/reports', icon: BarChart3, visible: open('/accounting/reports') },
        { name: 'قفل و بستن سال مالی', path: '/accounting/fiscal-closing', icon: Lock, visible: open('/accounting/fiscal-closing') },
      ]
    },
    {
      id: 'system',
      title: 'مدیریت و سامانه',
      groupIcon: Settings,
      items: [
        { name: 'رویدادها و خودکارسازی سازمانی', path: '/domain-events', icon: Zap, visible: open('/domain-events') },
        { name: 'طراح فرایند و گردش کار', path: '/workflow-designer', icon: Workflow, visible: open('/workflow-designer') },
        { name: 'مدیریت کاربران و نقش‌ها', path: '/users', icon: Users, visible: open('/users') },
        { name: 'تنظیمات سامانه', path: '/settings', icon: Settings, visible: open('/settings') },
        { name: 'سجل تغییرات', path: '/activity-logs', icon: ShieldAlert, visible: open('/activity-logs') },
      ]
    }
  ];
}

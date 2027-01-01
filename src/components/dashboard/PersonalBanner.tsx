import { useState, useEffect } from 'react';
import { Sun, Sunrise, Sunset, Moon } from 'lucide-react';
import { getTodayJalaliDate, displayClockNow } from '../../utils';
import { User } from '../../types';

interface PersonalBannerProps {
  user: User;
}

/** v12: the greeting, the day and the clock in one low row, so the day's numbers and work are the first thing on the page */
export function PersonalBanner({ user }: PersonalBannerProps) {
  const [currentTime, setCurrentTime] = useState<string>('');
  const [currentDateStr, setCurrentDateStr] = useState<string>('');

  useEffect(() => {
    // v9.0.293 (TD-683): ساعت منطقه زمانی نمایش، نه ساعت دستگاه
    const updateTime = () => {
      setCurrentTime(displayClockNow().time);
    };

    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      setCurrentDateStr(displayClockNow().dateLabel);
    } catch {
      setCurrentDateStr(getTodayJalaliDate());
    }
  }, []);

  // Time of day greeting
  const getGreeting = () => {
    const hour = displayClockNow().hour;
    if (hour >= 5 && hour < 11) {
      return { text: 'صبح بخیر و پر از انگیزه', icon: Sunrise, bgGradient: 'from-amber-500/10 via-orange-500/5 to-transparent', iconColor: 'text-amber-500' };
    } else if (hour >= 11 && hour < 16) {
      return { text: 'ظهر بخیر و روزتان پربرکت', icon: Sun, bgGradient: 'from-sky-500/10 via-blue-500/5 to-transparent', iconColor: 'text-sky-500' };
    } else if (hour >= 16 && hour < 20) {
      return { text: 'عصر بخیر و خدا قوت', icon: Sunset, bgGradient: 'from-indigo-500/10 via-purple-500/5 to-transparent', iconColor: 'text-indigo-500' };
    } else {
      return { text: 'شب بخیر و لحظاتتان آرام', icon: Moon, bgGradient: 'from-purple-900/10 via-slate-800/5 to-transparent', iconColor: 'text-purple-400' };
    }
  };

  const greeting = getGreeting();
  const GreetingIcon = greeting.icon;

  const displayName = user?.full_name || (user as any)?.fullName || user?.username || 'کاربر گرامی';

  return (
    <div className={`bg-white border border-slate-200/80 rounded-3xl px-5 py-3 shadow-xs bg-gradient-to-r ${greeting.bgGradient} flex flex-wrap items-center justify-between gap-x-4 gap-y-2`}>
      <h1 className="text-base sm:text-lg font-black text-slate-800 flex items-center gap-2 min-w-0">
        <GreetingIcon size={18} className={`shrink-0 ${greeting.iconColor}`} aria-hidden="true" />
        <span>سلام، {displayName} عزیز! <span className="text-xs font-medium text-slate-500">{greeting.text}</span></span>
      </h1>
      <p className="flex items-center gap-2 text-xs text-slate-600 font-medium">
        <span>{currentDateStr}</span>
        <span className="font-bold tabular-nums">{currentTime}</span>
      </p>
    </div>
  );
}

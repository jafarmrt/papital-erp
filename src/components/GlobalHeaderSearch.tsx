import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { confirmLeaveIfDirty, leaveNavigateOptions } from '../hooks/useUnsavedChangesGuard';
import { Search, X, Loader2 } from 'lucide-react';
import { useSearch } from '../SearchContext';
import { fetchJson } from '../api';
import { GlobalSearchResultList } from './search/GlobalSearchResultList';
import { emptyGlobalSearchResult, readGlobalSearchResult, type GlobalSearchResult } from '../lib/search/globalSearchResult';
import { GLOBAL_SEARCH_MAX_LENGTH, globalSearchTarget, type GlobalSearchHit } from '../lib/search/globalSearchTarget';

export default function GlobalHeaderSearch() {
  // OBS-R2-91: the header keeps its own text; the shared page filter is set only when a hit opens its list
  const { setSearchForNavigation } = useSearch();
  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GlobalSearchResult>(emptyGlobalSearchResult);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keyboard shortcut (Ctrl+K or Command+K or /)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      } else if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Fetch quick results when searchQuery changes
  useEffect(() => {
    if (!searchQuery.trim()) {
      setResults(emptyGlobalSearchResult());
      setLoading(false);
      return;
    }

    setLoading(true);
    // V9 Phase 4.2: لغو درخواست قبلی هنگام تایپ کاربر — پاسخ کهنه هرگز جدید را بازنویسی نمی‌کند
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchJson(`/global-search?q=${encodeURIComponent(searchQuery.trim())}`, { signal: controller.signal })
        .then((res: unknown) => {
          if (!controller.signal.aborted && res) setResults(readGlobalSearchResult(res));
        })
        .catch(err => {
          if (err?.name === 'AbortError') return;
          console.error('Global search error:', err);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // TD-1155: the result opens its list searched by its own key (the shared search the list pages read)
  // v10.2.1 (10.2 package 2): a page holding unsaved changes asks first
  const handleSelectResult = async (hit: GlobalSearchHit) => {
    const target = globalSearchTarget(hit);
    setIsOpen(false);
    if (!(await confirmLeaveIfDirty())) return;
    setSearchQuery('');
    setSearchForNavigation(target.search, target.path);
    void navigate(target.path, leaveNavigateOptions());
  };

  return (
    <div className="relative w-full max-w-lg font-sans" ref={containerRef}>
      <div className="relative flex items-center">
        <Search className="absolute right-3.5 text-slate-400 pointer-events-none" size={18} />
        <input 
          ref={inputRef}
          type="text" 
          placeholder="جست‌وجوی سراسری کالا، مشتری، فاکتور، سند، فیش، مبلغ... (Ctrl+K)" 
          value={searchQuery}
          maxLength={GLOBAL_SEARCH_MAX_LENGTH}
          onFocus={() => setIsOpen(true)}
          onChange={e => {
            setSearchQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          className="w-full pr-10 pl-16 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50/80 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent shadow-xs transition-all placeholder:text-slate-400" 
        />
        <div className="absolute left-2.5 flex items-center gap-1">
          {searchQuery ? (
            <button
              onClick={() => {
                setSearchQuery('');
                setIsOpen(false);
                inputRef.current?.focus();
              }}
              className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
              title="پاک کردن جست‌وجو"
            >
              <X size={15} />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-600 bg-slate-200/70 border border-slate-300 rounded shadow-2xs">
              Ctrl+K
            </kbd>
          )}
        </div>
      </div>

      {/* Floating Results Modal */}
      {isOpen && searchQuery.trim().length > 0 && (
        <div className="absolute top-full right-0 left-0 mt-2 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-50 max-h-[75vh] flex flex-col transition-all">
          <div className="p-3 bg-slate-50 border-b flex justify-between items-center text-xs text-slate-500">
            <span className="font-semibold flex items-center gap-1.5">
              🔍 نتایج جست‌وجوی سریع برای «{searchQuery}»
            </span>
            {loading && <Loader2 className="animate-spin text-blue-600" size={15} />}
          </div>

          <div className="overflow-y-auto p-2 space-y-3 custom-scrollbar flex-1">
            <GlobalSearchResultList results={results} loading={loading} onSelect={hit => void handleSelectResult(hit)} />
          </div>

          <div className="p-2 bg-slate-100 border-t text-[11px] text-slate-600 flex justify-between items-center px-4">
            <span>کلیک روی هر مورد برای انتقال مستقیم</span>
            <span className="font-mono text-[10px] text-slate-600">ESC برای بستن</span>
          </div>
        </div>
      )}
    </div>
  );
}

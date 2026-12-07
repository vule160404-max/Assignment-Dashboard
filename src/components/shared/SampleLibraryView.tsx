import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  SITE_ORIGIN,
  getSampleCanonicalPath,
  getSchoolHubPath,
  getSchoolHubUrl,
  parseSampleRouteFromLocation,
  syncDocumentSeoMeta,
  toSchoolSlug,
  type OrderPrefillData,
} from '../../lib/sampleSeo';
import {
  fetchSampleCatalog,
  getShortSchoolName,
  type SampleCatalogIndex,
  type SampleCatalogItem,
} from '../../services/sampleLibraryService';
import { SampleReaderView } from './SampleReaderView';

interface SampleLibraryViewProps {
  isAdmin?: boolean;
  resetToCatalogNonce?: number;
  onOrderNow: (prefill?: OrderPrefillData) => void;
  onBackHome: () => void;
}

const ITEMS_PER_PAGE = 10;
const FEATURED_SCHOOL_LIMIT = 8;

type AttachmentFilter = 'all' | 'tables' | 'images' | 'appendix' | 'references';
type SortMode = 'default' | 'longest' | 'richest';

function buildPaginationWindow(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) {
    pages.push(p);
  }
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export function SampleLibraryView({
  isAdmin = false,
  resetToCatalogNonce = 0,
  onOrderNow,
}: SampleLibraryViewProps) {
  const [catalog, setCatalog] = useState<SampleCatalogIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [showAllSchools, setShowAllSchools] = useState(false);

  const initialRoute = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        isSamplesRoute: true,
        sampleSlug: null,
        courseCodeSlug: null,
        schoolSlug: null,
      };
    }
    return parseSampleRouteFromLocation(window.location);
  }, []);

  const [selectedSlug, setSelectedSlug] = useState<string | null>(
    initialRoute.sampleSlug
  );
  const [pendingCourseCode, setPendingCourseCode] = useState<string | null>(
    initialRoute.courseCodeSlug
  );
  const [pendingSchoolSlug, setPendingSchoolSlug] = useState<string | null>(
    initialRoute.schoolSlug
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [majorFilter, setMajorFilter] = useState<string>('all');
  const [countryFilter, setCountryFilter] = useState<string>('all');
  const [attachmentFilter, setAttachmentFilter] = useState<AttachmentFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('default');
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    if (!resetToCatalogNonce) return;
    setSelectedSlug(null);
    setPendingCourseCode(null);
    setPendingSchoolSlug(null);
    setSchoolFilter('all');
    setCurrentPage(1);
    if (typeof window !== 'undefined' && window.location.pathname !== '/samples') {
      window.history.pushState({}, '', '/samples');
    }
  }, [resetToCatalogNonce]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchSampleCatalog(reloadNonce > 0)
      .then((data) => {
        if (!cancelled) {
          setCatalog(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không thể tải thư viện bài mẫu.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  const rawItems = catalog?.items ?? [];
  const items = useMemo(() => {
    const seen = new Set<string>();
    return rawItems.filter((it) => {
      if (!it.slug || seen.has(it.slug)) return false;
      seen.add(it.slug);
      return true;
    });
  }, [rawItems]);
  const schools = catalog?.schools ?? [];

  useEffect(() => {
    if (!pendingCourseCode || items.length === 0) return;
    const upper = pendingCourseCode.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const matched = items.find(
      (i) => i.courseCode.replace(/[^A-Z0-9]/gi, '').toUpperCase() === upper
    );
    if (matched) {
      setSelectedSlug(matched.slug);
    } else {
      setSearchQuery(pendingCourseCode);
    }
    setPendingCourseCode(null);
  }, [pendingCourseCode, items]);

  useEffect(() => {
    if (!pendingSchoolSlug || schools.length === 0) return;
    const matchedIdx = schools.findIndex(
      (s) => toSchoolSlug(s.name) === pendingSchoolSlug.toLowerCase()
    );
    if (matchedIdx >= 0) {
      setSchoolFilter(schools[matchedIdx].name);
      if (matchedIdx >= FEATURED_SCHOOL_LIMIT) {
        setShowAllSchools(true);
      }
    }
    setPendingSchoolSlug(null);
  }, [pendingSchoolSlug, schools]);

  useEffect(() => {
    const onPopState = () => {
      const route = parseSampleRouteFromLocation(window.location);
      setSelectedSlug(route.sampleSlug);
      if (route.schoolSlug && schools.length > 0) {
        const matched = schools.find(
          (s) => toSchoolSlug(s.name) === route.schoolSlug?.toLowerCase()
        );
        setSchoolFilter(matched ? matched.name : 'all');
      } else if (!route.sampleSlug) {
        setSchoolFilter('all');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [schools]);

  const activeItem: SampleCatalogItem | null = useMemo(() => {
    if (!selectedSlug || items.length === 0) return null;
    return (
      items.find(
        (item) => item.slug === selectedSlug || item.id === selectedSlug
      ) || null
    );
  }, [items, selectedSlug]);

  useEffect(() => {
    if (typeof window === 'undefined' || loading) return;
    if (window.location.pathname === '/dat-bai') return;

    if (activeItem) {
      const targetPath = getSampleCanonicalPath(activeItem.slug);
      if (window.location.pathname !== targetPath || window.location.search) {
        window.history.replaceState({}, '', targetPath);
      }
      return;
    }

    if (schoolFilter !== 'all') {
      const targetPath = getSchoolHubPath(schoolFilter);
      if (window.location.pathname !== targetPath || window.location.search) {
        window.history.replaceState({}, '', targetPath);
      }
      const shortUni = getShortSchoolName(schoolFilter);
      const uniCount = items.filter((i) => i.school === schoolFilter).length;
      const uniCodes = Array.from(
        new Set(
          items
            .filter((i) => i.school === schoolFilter && i.courseCode)
            .map((i) => i.courseCode)
        )
      ).slice(0, 6);
      syncDocumentSeoMeta({
        title: `Bài Mẫu Assignment ${schoolFilter} (${shortUni}) · ${uniCount} Mã Môn Chuẩn HD | AssignTrack`,
        description: `Tổng hợp ${uniCount} bài mẫu Assignment, Essay, Report đạt HD/DI tại ${schoolFilter}${
          uniCodes.length > 0 ? ` (gồm mã môn ${uniCodes.join(', ')})` : ''
        }. Xem phân tích Rubric và đặt bài viết mới độc bản 0% Turnitin & AI.`,
        canonicalUrl: getSchoolHubUrl(schoolFilter),
      });
      return;
    }

    if (window.location.pathname !== '/samples' || window.location.search) {
      window.history.replaceState({}, '', '/samples');
    }
    syncDocumentSeoMeta({
      title:
        'Thư Viện Bài Mẫu Đại Học Quốc Tế & Tra Cứu Mã Môn RMIT, Swinburne, Melbourne | AssignTrack',
      description:
        'Tra cứu bài mẫu Assignment, Report, Essay chuẩn High Distinction theo đúng mã môn học của 25 trường Đại học Quốc tế (RMIT, Swinburne, Deakin, Melbourne, Coventry...). Bóc tách Rubric & hỗ trợ viết bài mới độc bản 24/7.',
      canonicalUrl: `${SITE_ORIGIN}/samples`,
    });
  }, [activeItem, schoolFilter, items, loading]);

  const visibleSchools = useMemo(
    () => (showAllSchools ? schools : schools.slice(0, FEATURED_SCHOOL_LIMIT)),
    [schools, showAllSchools]
  );
  const hiddenSchoolCount = Math.max(0, schools.length - FEATURED_SCHOOL_LIMIT);

  const sniperCourseCodes = useMemo(() => {
    const seen = new Set<string>();
    const result: Array<{ code: string; slug: string; school: string; title: string }> = [];
    for (const item of items) {
      if (!item.courseCode) continue;
      if (schoolFilter !== 'all' && item.school !== schoolFilter) continue;
      const upper = item.courseCode.toUpperCase();
      if (seen.has(upper)) continue;
      seen.add(upper);
      result.push({
        code: item.courseCode,
        slug: item.slug,
        school: getShortSchoolName(item.school),
        title: item.title,
      });
    }
    return result.slice(0, 10);
  }, [items, schoolFilter]);

  const majors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.major) {
        counts.set(item.major, (counts.get(item.major) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [items]);

  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.country) {
        counts.set(item.country, (counts.get(item.country) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [items]);

  const filteredSamples = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (schoolFilter !== 'all' && item.school !== schoolFilter) return false;
      if (majorFilter !== 'all' && item.major !== majorFilter) return false;
      if (countryFilter !== 'all' && item.country !== countryFilter) return false;
      if (attachmentFilter === 'tables' && item.tableCount === 0) return false;
      if (attachmentFilter === 'images' && item.imageCount === 0) return false;
      if (attachmentFilter === 'appendix' && !item.hasAppendix) return false;
      if (attachmentFilter === 'references' && !item.hasReferences) return false;

      if (!q) return true;
      const haystack = [
        item.title,
        item.courseCode,
        item.school,
        item.major,
        item.country,
        item.excerpt,
        ...item.subjects,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (sortMode === 'longest') {
      return [...list].sort((a, b) => b.wordCount - a.wordCount);
    }
    if (sortMode === 'richest') {
      return [...list].sort(
        (a, b) =>
          b.tableCount * 3 +
          b.imageCount * 2 +
          (b.hasAppendix ? 2 : 0) -
          (a.tableCount * 3 + a.imageCount * 2 + (a.hasAppendix ? 2 : 0))
      );
    }
    return list;
  }, [
    items,
    searchQuery,
    schoolFilter,
    majorFilter,
    countryFilter,
    attachmentFilter,
    sortMode,
  ]);

  const hasActiveFilter =
    searchQuery.trim() !== '' ||
    schoolFilter !== 'all' ||
    majorFilter !== 'all' ||
    countryFilter !== 'all' ||
    attachmentFilter !== 'all' ||
    sortMode !== 'default';

  const resetAllFilters = () => {
    setSearchQuery('');
    setSchoolFilter('all');
    setMajorFilter('all');
    setCountryFilter('all');
    setAttachmentFilter('all');
    setSortMode('default');
    setCurrentPage(1);
    window.history.pushState({}, '', '/samples');
  };

  const totalPages = Math.max(1, Math.ceil(filteredSamples.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedSamples = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return filteredSamples.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredSamples, safePage]);

  const paginationItems = useMemo(
    () => buildPaginationWindow(safePage, totalPages),
    [safePage, totalPages]
  );

  const handleOpenSample = (slug: string) => {
    window.history.pushState({}, '', getSampleCanonicalPath(slug));
    setSelectedSlug(slug);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectSchool = (schoolName: string) => {
    const next = schoolName === schoolFilter ? 'all' : schoolName;
    setSelectedSlug(null);
    setSchoolFilter(next);
    setCurrentPage(1);
    window.history.pushState(
      {},
      '',
      next === 'all' ? '/samples' : getSchoolHubPath(next)
    );
  };

  const handleChangePage = (page: number) => {
    setCurrentPage(page);
    document
      .getElementById('sample-catalog-results')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (activeItem) {
    return (
      <SampleReaderView
        activeItem={activeItem}
        allItems={items}
        isAdmin={isAdmin}
        onSelectSample={handleOpenSample}
        onSelectSchool={(uniName) => {
          setSelectedSlug(null);
          setSchoolFilter(uniName);
          setCurrentPage(1);
          window.history.pushState({}, '', getSchoolHubPath(uniName));
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onBackToList={() => {
          setSelectedSlug(null);
          window.history.pushState(
            {},
            '',
            schoolFilter !== 'all' ? getSchoolHubPath(schoolFilter) : '/samples'
          );
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOrderNow={onOrderNow}
      />
    );
  }

  return (
    <div className="bg-[#F8FAFF] min-h-[calc(100vh-4rem)] pb-20">
      {/* Clean Editorial Archive Header */}
      <header className="bg-white border-b border-[#D5E2F6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="space-y-2">
              <h1 className="text-2xl sm:text-[32px] font-semibold tracking-tight text-[#0A162E] leading-tight">
                {schoolFilter !== 'all'
                  ? `Bài mẫu Học thuật · ${schoolFilter}`
                  : 'Thư viện Bài mẫu Học thuật'}
              </h1>
              <p className="text-xs sm:text-sm text-[#475874] max-w-[68ch] leading-relaxed">
                Lưu trữ {items.length || 73} bài luận, báo cáo và phân tích số liệu đạt High Distinction từ{' '}
                {schools.length || 25} trường Đại học Quốc tế (Úc, Anh, Mỹ, Canada) để đối chiếu cấu trúc Rubric &amp; trích dẫn.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                document
                  .getElementById('sample-catalog-results')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="w-full lg:w-[400px] shrink-0"
            >
              <div className="flex items-center bg-[#F4F8FE] border border-[#D5E2F6] focus-within:bg-white focus-within:border-[#0B2559] focus-within:ring-3 focus-within:ring-[#0B2559]/8 rounded-xl p-1 transition-[background-color,border-color,box-shadow]">
                <Search className="w-4 h-4 text-[#475874] ml-3 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Tìm mã môn (BUSM2570), tên trường..."
                  className="w-full px-2.5 py-1.5 text-[16px] sm:text-sm text-[#0A162E] placeholder:text-slate-400 bg-transparent focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCurrentPage(1);
                    }}
                    aria-label="Xóa từ khóa"
                    className="p-1.5 text-slate-400 hover:text-[#0A162E] rounded-lg shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : null}
                <button
                  type="submit"
                  className="btn-oxford px-3.5 py-1.5 rounded-lg text-xs font-semibold shrink-0"
                >
                  Tìm
                </button>
              </div>
            </form>
          </div>

          {/* Flat, Untruncated University & Course-Code Index */}
          {!loading && !error && schools.length > 0 && (
            <div className="pt-5 border-t border-[#D5E2F6]/70 space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[#475874] mr-1.5">
                  Trường:
                </span>
                <a
                  href="/samples"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                      e.preventDefault();
                      setSchoolFilter('all');
                      setCurrentPage(1);
                      window.history.pushState({}, '', '/samples');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    schoolFilter === 'all'
                      ? 'pill-oxford-active border-[#0B2559]'
                      : 'btn-press bg-white border-[#D5E2F6] text-[#0A162E] hover:border-[#12489B] hover:bg-[#F4F8FE]'
                  }`}
                >
                  <span>Tất cả</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      schoolFilter === 'all' ? 'text-[#93C5FD]' : 'text-[#475874]'
                    }`}
                  >
                    {items.length}
                  </span>
                </a>

                {visibleSchools.map((uni) => {
                  const isSelected = schoolFilter === uni.name;
                  return (
                    <a
                      key={uni.name}
                      href={getSchoolHubPath(uni.name)}
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                          e.preventDefault();
                          handleSelectSchool(uni.name);
                        }
                      }}
                      title={`${uni.name} (${uni.count} bài mẫu)`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        isSelected
                          ? 'pill-oxford-active border-[#0B2559] font-semibold'
                          : 'btn-press bg-white border-[#D5E2F6] text-[#0A162E] hover:border-[#12489B] hover:bg-[#F4F8FE]'
                      }`}
                    >
                      <span>{getShortSchoolName(uni.name)}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isSelected ? 'text-[#93C5FD]' : 'text-[#475874]'
                        }`}
                      >
                        {uni.count}
                      </span>
                    </a>
                  );
                })}

                {hiddenSchoolCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllSchools((v) => !v)}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#12489B] hover:bg-[#EBF2FE] transition-colors"
                  >
                    <span>
                      {showAllSchools
                        ? 'Thu gọn'
                        : `+${hiddenSchoolCount} trường khác`}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        showAllSchools ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                )}
              </div>

              {sniperCourseCodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
                  <span className="font-semibold text-[#475874] mr-0.5">
                    Mã môn phổ biến:
                  </span>
                  {sniperCourseCodes.map((entry) => (
                    <a
                      key={entry.slug}
                      href={getSampleCanonicalPath(entry.slug)}
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                          e.preventDefault();
                          handleOpenSample(entry.slug);
                        }
                      }}
                      title={`${entry.code} (${entry.school}) · ${entry.title}`}
                      className="font-mono text-[11.5px] font-medium text-[#0B2559] hover:text-[#12489B] bg-[#EBF2FE] hover:bg-[#D6E6FF] px-2 py-0.5 rounded-md transition-colors"
                    >
                      {entry.code}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <section
        id="sample-catalog"
        className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-5"
      >
        {loading ? (
          <div className="py-20 bg-white rounded-2xl border border-[#D5E2F6] flex flex-col items-center justify-center gap-3 text-[#475874]">
            <Loader2 className="w-6 h-6 text-[#12489B] animate-spin" />
            <div className="text-xs sm:text-sm font-medium">
              Đang tải danh mục bài mẫu học thuật...
            </div>
          </div>
        ) : error ? (
          <div className="py-16 px-6 bg-white rounded-2xl border border-red-200 text-center space-y-3">
            <AlertCircle className="w-7 h-7 text-red-500 mx-auto" />
            <div className="text-sm font-bold text-[#0A162E]">{error}</div>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="btn-oxford inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Thử tải lại</span>
            </button>
          </div>
        ) : (
          <>
            <div
              id="sample-catalog-results"
              className="scroll-mt-24 flex flex-col md:flex-row md:items-center justify-between gap-3"
            >
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
                <select
                  value={majorFilter}
                  onChange={(e) => {
                    setMajorFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 rounded-xl bg-white border border-[#D5E2F6] font-medium text-[#0A162E] focus:outline-none focus:border-[#0B2559]"
                >
                  <option value="all">Tất cả chuyên ngành ({majors.length})</option>
                  {majors.map((m) => (
                    <option key={m.name} value={m.name}>
                      {m.name} ({m.count})
                    </option>
                  ))}
                </select>

                <select
                  value={countryFilter}
                  onChange={(e) => {
                    setCountryFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 rounded-xl bg-white border border-[#D5E2F6] font-medium text-[#0A162E] focus:outline-none focus:border-[#0B2559]"
                >
                  <option value="all">Mọi quốc gia</option>
                  {countries.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.count})
                    </option>
                  ))}
                </select>

                <select
                  value={attachmentFilter}
                  onChange={(e) => {
                    setAttachmentFilter(e.target.value as AttachmentFilter);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 rounded-xl bg-white border border-[#D5E2F6] font-medium text-[#0A162E] focus:outline-none focus:border-[#0B2559]"
                >
                  <option value="all">Mọi cấu trúc bài</option>
                  <option value="tables">Có bảng số liệu</option>
                  <option value="images">Có hình / biểu đồ</option>
                  <option value="appendix">Có Phụ lục (Appendix)</option>
                  <option value="references">Có danh mục References</option>
                </select>

                <select
                  value={sortMode}
                  onChange={(e) => {
                    setSortMode(e.target.value as SortMode);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 rounded-xl bg-white border border-[#D5E2F6] font-medium text-[#0A162E] focus:outline-none focus:border-[#0B2559]"
                >
                  <option value="default">Sắp xếp: Tiêu biểu</option>
                  <option value="longest">Độ dài từ cao nhất</option>
                  <option value="richest">Nhiều Bảng &amp; Hình nhất</option>
                </select>

                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="col-span-2 sm:col-span-1 px-3 py-2 rounded-xl text-xs font-semibold text-[#12489B] hover:bg-[#EBF2FE] transition-colors text-left sm:text-center"
                  >
                    Đặt lại bộ lọc
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between md:justify-end gap-2.5 text-xs text-[#475874] shrink-0">
                <span className="tabular-nums">
                  <strong className="font-semibold text-[#0A162E]">
                    {filteredSamples.length}
                  </strong>{' '}
                  bài mẫu
                </span>
                {totalPages > 1 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="font-mono text-[11.5px] tabular-nums">
                      Trang {safePage}/{totalPages}
                    </span>
                  </>
                )}
              </div>
            </div>

            {filteredSamples.length === 0 ? (
              <div className="py-16 px-6 text-center bg-white rounded-2xl border border-[#D5E2F6] space-y-3">
                <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-[#0A162E]">
                  Không tìm thấy bài mẫu khớp bộ lọc hiện tại
                </div>
                <p className="text-xs text-[#475874] max-w-md mx-auto leading-relaxed">
                  Bạn có thể xóa bộ lọc hoặc gửi trực tiếp đề bài &amp; Rubric để đội ngũ học thuật tư vấn viết mới độc bản 100%.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="btn-oxford-light px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    Xem toàn bộ bài mẫu
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOrderNow(
                        searchQuery.trim()
                          ? {
                              subject: searchQuery.trim().toUpperCase(),
                              topic: `Đặt viết bài mới độc bản cho học phần: ${searchQuery.trim()}`,
                              sourceBadge: `Yêu cầu mã môn: ${searchQuery.trim().toUpperCase()}`,
                            }
                          : undefined
                      )
                    }
                    className="btn-oxford inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    <span>Nhận báo giá riêng cho môn này</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {paginatedSamples.map((sample) => {
                    const shortSchool = getShortSchoolName(sample.school);
                    const specParts: string[] = [
                      `${sample.wordCount.toLocaleString('vi-VN')} từ`,
                    ];
                    if (sample.tableCount > 0) {
                      specParts.push(`${sample.tableCount} bảng`);
                    }
                    if (sample.imageCount > 0) {
                      specParts.push(`${sample.imageCount} hình`);
                    }
                    if (sample.hasReferences) {
                      specParts.push('References');
                    }
                    if (sample.hasAppendix) {
                      specParts.push('Appendix');
                    }

                    return (
                      <a
                        key={sample.slug}
                        href={getSampleCanonicalPath(sample.slug)}
                        onClick={(e) => {
                          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                            e.preventDefault();
                            handleOpenSample(sample.slug);
                          }
                        }}
                        className="group cursor-pointer rounded-xl bg-white border border-[#D5E2F6] hover:border-[#12489B]/60 p-5 flex flex-col justify-between shadow-[0_2px_8px_rgba(11,37,89,0.03)] transition-colors text-left"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 min-w-0 text-[#475874] truncate">
                              {sample.courseCode && (
                                <>
                                  <span className="font-mono font-bold text-[#0B2559] shrink-0">
                                    {sample.courseCode}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                </>
                              )}
                              <span className="font-medium text-[#0A162E] truncate">
                                {shortSchool}
                              </span>
                              {sample.major && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="truncate">{sample.major}</span>
                                </>
                              )}
                            </div>

                            {sample.gradeLabel && (
                              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200/80 text-emerald-800 font-mono text-[11px] font-bold shrink-0">
                                {sample.gradeLabel}
                              </span>
                            )}
                          </div>

                          <h3 className="text-[15.5px] sm:text-base font-bold text-[#0A162E] group-hover:text-[#12489B] transition-colors leading-snug line-clamp-2">
                            {sample.title}
                          </h3>

                          <p className="text-[13px] text-[#475874] leading-relaxed line-clamp-2">
                            {sample.excerpt}
                          </p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-[#D5E2F6]/60 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
                          <span className="text-[#475874] font-mono text-[11.5px] tabular-nums">
                            {specParts.join(' · ')}
                          </span>

                          <span className="inline-flex items-center gap-1 font-semibold text-[#0B2559] group-hover:text-[#12489B] shrink-0 transition-colors ml-auto">
                            <span>Xem bài mẫu</span>
                            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                          </span>
                        </div>
                      </a>
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <nav
                    aria-label="Phân trang thư viện bài mẫu"
                    className="flex items-center justify-center gap-1.5 pt-2 flex-wrap"
                  >
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => handleChangePage(safePage - 1)}
                      className="btn-oxford-light inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Trước</span>
                    </button>

                    {paginationItems.map((entry, idx) =>
                      entry === 'ellipsis' ? (
                        <span
                          key={`ellipsis-${idx}`}
                          className="px-2 text-xs font-semibold text-slate-400 select-none"
                        >
                          ...
                        </span>
                      ) : (
                        <button
                          key={entry}
                          type="button"
                          onClick={() => handleChangePage(entry)}
                          className={`w-9 h-9 rounded-xl text-xs font-bold font-mono tabular-nums ${
                            entry === safePage
                              ? 'pill-oxford-active'
                              : 'btn-oxford-light'
                          }`}
                        >
                          {entry}
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => handleChangePage(safePage + 1)}
                      className="btn-oxford-light inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <span>Sau</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </nav>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

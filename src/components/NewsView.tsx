import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronRight, Newspaper, Play } from 'lucide-react';
import { formatRelativeTime } from '../lib/football';
import type {
  NewsArticle,
  NewsCategoriesResponse,
  NewsCategoryHighlight,
  NewsCategoryTarget,
  NewsResponse,
} from '../lib/types';

export type NewsNavMode = 'all' | 'category';
type MediaFilter = 'all' | 'stories' | 'video';

interface NewsViewProps {
  mode: NewsNavMode;
  onModeChange: (next: NewsNavMode) => void;
  selectedCategory: NewsCategoryTarget | null;
  onSelectCategory: (target: NewsCategoryTarget | null) => void;
  allData: NewsResponse | null;
  allLoading: boolean;
  allError: string | null;
  onRetryAll: () => void;
  categoriesData: NewsCategoriesResponse | null;
  categoriesLoading: boolean;
  categoriesError: string | null;
  onRetryCategories: () => void;
  categoryFeed: NewsResponse | null;
  categoryFeedLoading: boolean;
  categoryFeedError: string | null;
  onRetryCategoryFeed: () => void;
  searchQuery: string;
}

function CrestBadge({
  src,
  alt,
  size = 'md',
  fallback = 'bbc',
}: {
  src?: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
  fallback?: 'bbc' | 'club';
}) {
  const [failed, setFailed] = useState(false);
  const dim =
    size === 'lg'
      ? 'w-11 h-11 p-1.5 rounded-xl'
      : size === 'sm'
        ? 'w-5 h-5 rounded-sm'
        : 'w-9 h-9 p-1.5 rounded-lg';

  if (!src || failed) {
    if (size === 'sm') {
      return <Newspaper className="w-4 h-4 text-zinc-300 shrink-0" aria-hidden="true" />;
    }
    return (
      <span
        className={`${dim} bg-black/55 backdrop-blur-sm border border-white/[0.12] inline-flex items-center justify-center shrink-0`}
      >
        {fallback === 'bbc' ? (
          <span className="font-display text-[11px] font-bold tracking-wider text-white leading-none">
            BBC
          </span>
        ) : (
          <Newspaper className="w-4 h-4 text-zinc-300" aria-hidden="true" />
        )}
      </span>
    );
  }

  if (size === 'sm') {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-5 h-5 object-contain shrink-0"
      />
    );
  }

  return (
    <span
      className={`${dim} bg-black/50 backdrop-blur-md border border-white/[0.12] inline-flex items-center justify-center shrink-0`}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </span>
  );
}

function NewsThumb({ src, alt, isVideo }: { src?: string; alt: string; isVideo?: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return (
      <div className="relative aspect-[16/9] w-full bg-[#16161B] flex items-center justify-center overflow-hidden">
        <Newspaper className="w-7 h-7 text-zinc-700" aria-hidden="true" />
        {isVideo && (
          <span className="w-9 h-9 rounded-full bg-white text-[#0A0A0C] inline-flex items-center justify-center shadow-lg absolute">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="relative aspect-[16/9] w-full bg-[#16161B] overflow-hidden">
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailedSrc(src)}
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
      />
      {isVideo && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="w-10 h-10 rounded-full bg-white/95 text-[#0A0A0C] inline-flex items-center justify-center shadow-xl">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        </span>
      )}
    </div>
  );
}

function CategoryPhotoTile({
  item,
  aspect,
  onOpen,
  compact = false,
}: {
  item: NewsCategoryHighlight;
  aspect: string;
  onOpen: () => void;
  compact?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const photo = item.latest?.image && !imgFailed ? item.latest.image : '';
  const rel = item.latest?.published ? formatRelativeTime(item.latest.published) : '';

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`group relative w-full ${aspect} rounded-xl overflow-hidden border border-white/[0.08] bg-[#121216] hover:border-white/[0.28] transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60`}
    >
      {photo ? (
        <img
          src={photo}
          alt={item.latest?.headline || item.name}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C1C22] via-[#131317] to-[#0B0B0D]" />
      )}

      {/* Measured contrast scrim for crisp WCAG AA legibility over any photo */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-[#08080A]/65 to-[#08080A]/20"
        aria-hidden="true"
      />

      <div className={`relative z-10 h-full flex flex-col justify-between ${compact ? 'p-3.5' : 'p-4 sm:p-5'}`}>
        <div className="flex items-start justify-between gap-2">
          <CrestBadge
            src={item.logoUrl}
            alt={item.shortName}
            size={compact ? 'md' : 'md'}
            fallback={item.kind === 'bbc' ? 'bbc' : 'club'}
          />
          <ChevronRight
            className="w-4 h-4 text-white/60 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0 mt-1"
            aria-hidden="true"
          />
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <h3
              className={`font-display font-bold text-white tracking-tight leading-none truncate ${
                compact ? 'text-lg' : 'text-xl sm:text-2xl'
              }`}
            >
              {compact ? item.shortName : item.name}
            </h3>
            {rel && (
              <span className="font-mono text-[10px] text-zinc-300/90 tabular-nums shrink-0">
                {rel}
              </span>
            )}
          </div>
          {item.latest ? (
            <p
              className={`text-zinc-200/90 leading-snug line-clamp-2 ${
                compact ? 'text-[11px]' : 'text-xs'
              }`}
            >
              {item.latest.headline}
            </p>
          ) : (
            <p className="text-[11px] text-zinc-500">No recent updates</p>
          )}
        </div>
      </div>
    </button>
  );
}

function CategoryRow({
  item,
  onOpen,
}: {
  item: NewsCategoryHighlight;
  onOpen: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const photo = item.latest?.image && !imgFailed ? item.latest.image : '';
  const rel = item.latest?.published ? formatRelativeTime(item.latest.published) : '';

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group w-full flex items-center gap-3.5 py-3 border-b border-white/[0.07] hover:bg-white/[0.025] px-2 -mx-2 rounded-lg transition-colors text-left min-h-[76px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
    >
      <div className="relative w-24 sm:w-28 aspect-[16/10] rounded-lg overflow-hidden bg-[#16161B] shrink-0">
        {photo ? (
          <img
            src={photo}
            alt={item.latest?.headline || item.name}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.05]"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Newspaper className="w-4 h-4 text-zinc-600" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-center gap-2 min-w-0">
          {item.kind === 'bbc' ? (
            <span className="font-display text-[10px] font-bold tracking-wider text-zinc-200 bg-white/[0.08] px-1.5 py-0.5 rounded shrink-0">
              BBC
            </span>
          ) : (
            <CrestBadge src={item.logoUrl} alt={item.shortName} size="sm" fallback="club" />
          )}
          <span className="text-sm font-semibold text-[#F5F5F7] truncate">{item.shortName}</span>
          {rel && (
            <>
              <span className="text-zinc-600 text-[11px]" aria-hidden="true">·</span>
              <span className="font-mono text-[10px] text-zinc-500 tabular-nums shrink-0">{rel}</span>
            </>
          )}
        </div>
        {item.latest ? (
          <p className="text-xs text-zinc-400 group-hover:text-zinc-200 transition-colors leading-snug line-clamp-2">
            {item.latest.headline}
          </p>
        ) : (
          <p className="text-xs text-zinc-600">No recent updates</p>
        )}
      </div>

      <ChevronRight
        className="w-4 h-4 text-zinc-600 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
        aria-hidden="true"
      />
    </button>
  );
}

function ArticleMeta({ article }: { article: NewsArticle }) {
  const rel = formatRelativeTime(article.published);
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
      <span className="truncate">
        {article.source}
        {article.leagueLabel && article.leagueLabel !== article.source ? ` · ${article.leagueLabel}` : ''}
      </span>
      {rel && <span className="tabular-nums shrink-0">{rel}</span>}
    </div>
  );
}

function ArticleFeedGrid({
  articles,
  loading,
  error,
  onRetry,
  visibleCount,
  onShowMore,
}: {
  articles: NewsArticle[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  visibleCount: number;
  onShowMore: () => void;
}) {
  if (loading && articles.length === 0) {
    return (
      <div className="space-y-6 animate-pulse" aria-label="Loading news">
        <div className="h-64 rounded-xl bg-white/[0.04]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="space-y-2.5">
              <div className="aspect-[16/9] rounded-xl bg-white/[0.04]" />
              <div className="h-4 w-5/6 rounded bg-white/[0.04]" />
              <div className="h-3 w-2/3 rounded bg-white/[0.03]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error && articles.length === 0) {
    return (
      <div className="py-20 text-center space-y-3">
        <Newspaper className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-400">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
        >
          Retry
        </button>
      </div>
    );
  }

  if (articles.length === 0) {
    return (
      <div className="py-20 text-center space-y-2">
        <Newspaper className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-300">No matching stories right now.</p>
      </div>
    );
  }

  const lead = articles[0];
  const gridItems = articles.slice(1, visibleCount);
  const remaining = Math.max(0, articles.length - visibleCount);

  return (
    <div className="space-y-6">
      <a
        href={lead.url}
        target="_blank"
        rel="noopener noreferrer"
        className="group grid grid-cols-1 md:grid-cols-[1.25fr_1fr] overflow-hidden rounded-xl border border-white/[0.08] bg-[#111114] hover:border-white/[0.22] transition-colors items-stretch"
      >
        <NewsThumb src={lead.image} alt={lead.headline} isVideo={lead.isVideo} />
        <div className="p-5 sm:p-6 flex flex-col justify-between gap-4 min-w-0">
          <div className="space-y-3">
            <ArticleMeta article={lead} />
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F5F5F7] leading-tight text-balance group-hover:underline underline-offset-4">
              {lead.headline}
            </h2>
            {lead.description && (
              <p className="text-sm text-zinc-400 leading-relaxed line-clamp-4">
                {lead.description}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between text-xs text-zinc-400 group-hover:text-white transition-colors pt-2 border-t border-white/[0.06]">
            <span>{lead.isVideo ? 'Watch highlight' : 'Read story'}</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" />
          </div>
        </div>
      </a>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {gridItems.map((article) => (
          <a
            key={article.id}
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111114] hover:border-white/[0.2] transition-colors"
          >
            <NewsThumb src={article.image} alt={article.headline} isVideo={article.isVideo} />
            <div className="p-3.5 flex flex-col flex-1 gap-1.5 min-w-0">
              <ArticleMeta article={article} />
              <h3 className="text-sm font-semibold text-[#F5F5F7] leading-snug line-clamp-2 group-hover:underline underline-offset-4">
                {article.headline}
              </h3>
              {article.description && (
                <p className="text-xs text-zinc-500 leading-relaxed line-clamp-2">
                  {article.description}
                </p>
              )}
            </div>
          </a>
        ))}
      </div>

      {remaining > 0 && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={onShowMore}
            className="px-5 py-2.5 rounded-lg bg-[#141418] border border-white/[0.12] text-xs font-medium text-zinc-200 hover:bg-white/[0.08] hover:text-white transition-colors min-h-[40px]"
          >
            Show {Math.min(48, remaining)} more ({remaining} left)
          </button>
        </div>
      )}
    </div>
  );
}

function toTarget(item: NewsCategoryHighlight): NewsCategoryTarget {
  if (item.kind === 'bbc') return { kind: 'bbc' };
  if (item.kind === 'league' && item.league) return { kind: 'league', league: item.league };
  return { kind: 'team', id: item.id, league: item.league || 'eng.1' };
}

export function NewsView({
  mode,
  onModeChange,
  selectedCategory,
  onSelectCategory,
  allData,
  allLoading,
  allError,
  onRetryAll,
  categoriesData,
  categoriesLoading,
  categoriesError,
  onRetryCategories,
  categoryFeed,
  categoryFeedLoading,
  categoryFeedError,
  onRetryCategoryFeed,
  searchQuery,
}: NewsViewProps) {
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [visibleCount, setVisibleCount] = useState<number>(48);

  const activeCategoryMeta = useMemo(() => {
    if (!selectedCategory || !categoriesData) return null;
    const allItems = [
      ...categoriesData.top6,
      ...categoriesData.competitions,
      ...categoriesData.more,
    ];
    return (
      allItems.find((item) => {
        if (selectedCategory.kind === 'bbc') return item.kind === 'bbc';
        if (selectedCategory.kind === 'league') {
          return item.kind === 'league' && item.league === selectedCategory.league;
        }
        return item.kind === 'team' && item.id === selectedCategory.id && item.league === selectedCategory.league;
      }) || null
    );
  }, [selectedCategory, categoriesData]);

  const filterArticles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (list: NewsArticle[]) =>
      list.filter((a) => {
        if (mediaFilter === 'stories' && a.isVideo) return false;
        if (mediaFilter === 'video' && !a.isVideo) return false;
        if (q) {
          const hay = `${a.headline} ${a.description} ${a.source} ${a.leagueLabel || ''} ${(a.categories || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [mediaFilter, searchQuery]);

  const filteredAll = useMemo(() => filterArticles(allData?.articles || []), [allData, filterArticles]);
  const filteredCategoryFeed = useMemo(
    () => filterArticles(categoryFeed?.articles || []),
    [categoryFeed, filterArticles]
  );

  const qNorm = searchQuery.trim().toLowerCase();
  const matchesCategorySearch = (item: NewsCategoryHighlight) => {
    if (!qNorm) return true;
    const hay = `${item.name} ${item.shortName} ${item.latest?.headline || ''}`.toLowerCase();
    return hay.includes(qNorm);
  };

  const filteredTop6 = (categoriesData?.top6 || []).filter(matchesCategorySearch);
  const filteredCompetitions = (categoriesData?.competitions || []).filter(matchesCategorySearch);
  const filteredMore = (categoriesData?.more || []).filter(matchesCategorySearch);
  const showFeedToggle = mode === 'all' || selectedCategory !== null;
  const activeCount = mode === 'all' ? filteredAll.length : filteredCategoryFeed.length;

  const openCategory = (item: NewsCategoryHighlight) => {
    setVisibleCount(48);
    setMediaFilter('all');
    onSelectCategory(toTarget(item));
  };

  return (
    <main className="flex-1 overflow-y-auto pb-20 md:pb-12">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">
        {/* Two-Tab Navigation Toolbar: All | Category */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-6" role="tablist" aria-label="News navigation">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'all'}
              onClick={() => {
                onModeChange('all');
                onSelectCategory(null);
                setVisibleCount(48);
              }}
              className={`pb-3 -mb-px text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 min-h-[44px] inline-flex items-end ${
                mode === 'all'
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              All
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'category'}
              onClick={() => {
                onModeChange('category');
                setVisibleCount(48);
              }}
              className={`pb-3 -mb-px text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 min-h-[44px] inline-flex items-end ${
                mode === 'category'
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              Category
            </button>
          </div>

          {showFeedToggle && (
            <div
              className="inline-flex items-center p-0.5 mb-2 rounded-lg bg-white/[0.04] border border-white/[0.07] shrink-0"
              role="group"
              aria-label="Filter media type"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'stories', label: 'Stories' },
                  { id: 'video', label: 'Video' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMediaFilter(opt.id)}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                    mediaFilter === opt.id ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ALL NEWS FEED */}
        {mode === 'all' ? (
          <div className="space-y-5">
            <div className="flex items-baseline gap-3">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Latest News
              </h1>
              {activeCount > 0 && (
                <span className="font-mono text-xs text-zinc-500 tabular-nums">
                  {activeCount} stories
                </span>
              )}
            </div>

            <ArticleFeedGrid
              articles={filteredAll}
              loading={allLoading}
              error={allError}
              onRetry={onRetryAll}
              visibleCount={visibleCount}
              onShowMore={() => setVisibleCount((prev) => prev + 48)}
            />
          </div>
        ) : selectedCategory ? (
          /* ENTERED CLUB / COMPETITION FEED */
          <div className="space-y-5">
            <div className="flex flex-col gap-4">
              <button
                type="button"
                onClick={() => {
                  onSelectCategory(null);
                  setMediaFilter('all');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors w-fit min-h-[36px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Category</span>
              </button>

              <div className="flex items-center gap-3.5">
                <CrestBadge
                  src={activeCategoryMeta?.logoUrl}
                  alt={activeCategoryMeta?.name || 'News'}
                  size="lg"
                  fallback={selectedCategory.kind === 'bbc' ? 'bbc' : 'club'}
                />
                <div className="min-w-0">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-none truncate">
                    {activeCategoryMeta?.name ||
                      categoryFeed?.teamName ||
                      (selectedCategory.kind === 'bbc' ? 'BBC Sport Football' : 'Feed')}
                  </h1>
                  <div className="flex items-center gap-2 mt-1.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                    <span>{filteredCategoryFeed.length} stories</span>
                    {categoryFeed?.sources && categoryFeed.sources.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{categoryFeed.sources.join(', ')}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <ArticleFeedGrid
              articles={filteredCategoryFeed}
              loading={categoryFeedLoading}
              error={categoryFeedError}
              onRetry={onRetryCategoryFeed}
              visibleCount={visibleCount}
              onShowMore={() => setVisibleCount((prev) => prev + 48)}
            />
          </div>
        ) : (
          /* CATEGORY DIRECTORY HUB */
          <div className="space-y-9">
            {categoriesLoading && !categoriesData ? (
              <div className="space-y-8 animate-pulse" aria-label="Loading categories">
                <div className="space-y-3">
                  <div className="h-5 w-28 rounded bg-white/[0.05]" />
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="aspect-[16/10] rounded-xl bg-white/[0.04]" />
                    ))}
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="h-5 w-32 rounded bg-white/[0.05]" />
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="aspect-[16/11] rounded-xl bg-white/[0.04]" />
                    ))}
                  </div>
                </div>
              </div>
            ) : categoriesError && !categoriesData ? (
              <div className="py-20 text-center space-y-3">
                <Newspaper className="w-7 h-7 text-zinc-600 mx-auto" />
                <p className="text-sm text-zinc-400">{categoriesError}</p>
                <button
                  type="button"
                  onClick={onRetryCategories}
                  className="px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
                >
                  Retry
                </button>
              </div>
            ) : filteredTop6.length === 0 && filteredCompetitions.length === 0 && filteredMore.length === 0 ? (
              <div className="py-20 text-center space-y-2">
                <Newspaper className="w-7 h-7 text-zinc-600 mx-auto" />
                <p className="text-sm text-zinc-300">No clubs or competitions match your search.</p>
              </div>
            ) : (
              <>
                {/* Top 6 Clubs */}
                {filteredTop6.length > 0 && (
                  <section className="space-y-3.5" aria-label="Top 6 clubs">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                        Top 6 Clubs
                      </h2>
                      <span className="font-mono text-[11px] text-zinc-500">Latest headlines</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {filteredTop6.map((club) => (
                        <CategoryPhotoTile
                          key={club.key}
                          item={club}
                          aspect="aspect-[16/10]"
                          onOpen={() => openCategory(club)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {/* All Competitions */}
                {filteredCompetitions.length > 0 && (
                  <section className="space-y-3.5" aria-label="Competitions">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                        Competitions
                      </h2>
                      <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                        {filteredCompetitions.length} leagues
                      </span>
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                      {filteredCompetitions.map((comp) => (
                        <CategoryPhotoTile
                          key={comp.key}
                          item={comp}
                          aspect="aspect-[4/3] sm:aspect-[16/11]"
                          compact
                          onOpen={() => openCategory(comp)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {/* Other Clubs & Sources */}
                {filteredMore.length > 0 && (
                  <section className="space-y-2.5" aria-label="More clubs and sources">
                    <div className="flex items-baseline justify-between gap-2 pb-1 border-b border-white/[0.08]">
                      <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                        More
                      </h2>
                      <span className="font-mono text-[11px] text-zinc-500">Global clubs & press</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8">
                      {filteredMore.map((item) => (
                        <CategoryRow
                          key={item.key}
                          item={item}
                          onOpen={() => openCategory(item)}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

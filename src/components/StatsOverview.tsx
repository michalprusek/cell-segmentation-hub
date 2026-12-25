import { logger } from '@/lib/logger';
import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Microscope, Image, FileUp, HardDrive } from 'lucide-react';
import apiClient, { type DashboardStats } from '@/lib/api';
import { useAuth, useLanguage } from '@/contexts/exports';
import { getErrorMessage } from '@/types';
import { StatsGrid } from '@/components/layout';

interface StatCardProps {
  /** Stable handle for tests: which tile a number landed in. */
  id: string;
  title: string;
  value: string;
  description: string;
  icon: React.ReactNode;
  /** Renders a shimmer in place of the value while the stats are fetching. */
  loading?: boolean;
  trend?: {
    value: string;
    isPositive: boolean;
  };
}

const StatCard = ({
  id,
  title,
  value,
  description,
  icon,
  loading,
  trend,
}: StatCardProps) => (
  // Card's default `p-6` header/content meant four full-width cards stacked on
  // a phone consumed roughly four screens before the project gallery came into
  // view. Tighter padding below `sm` (paired with the 2-up grid in
  // StatsOverview) puts the whole strip in one glance without dropping a
  // single number.
  <Card
    data-testid={`stat-card-${id}`}
    className="transition-all duration-300 hover:shadow-md dark:bg-gray-800 dark:border-gray-700"
  >
    <CardHeader className="flex flex-row items-start justify-between gap-2 p-4 pb-1 sm:p-6 sm:pb-2">
      <CardTitle className="text-xs font-medium text-gray-500 dark:text-gray-400 sm:text-sm">
        {title}
      </CardTitle>
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-900 dark:text-blue-400 sm:h-8 sm:w-8">
        {icon}
      </div>
    </CardHeader>
    <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
      {/* A literal "..." reads as a hang; a shimmer reads as work in
          progress. Same footprint either way, so the number does not jump
          into place when it lands. */}
      {loading ? (
        <Skeleton className="h-8 w-20" />
      ) : (
        <div className="text-2xl font-bold dark:text-white">{value}</div>
      )}
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {description}
      </p>
      {trend && (
        <div
          className={`text-xs mt-2 flex items-center ${trend.isPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
        >
          <span>{trend.value}</span>
          <svg
            className={`h-3 w-3 ml-1 ${!trend.isPositive ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M5 10l7-7m0 0l7 7m-7-7v18"
            />
          </svg>
        </div>
      )}
    </CardContent>
  </Card>
);

const StatsOverview = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const userId = user?.id;
  const [counts, setCounts] = useState<DashboardStats | null>(null);
  const [countsFailed, setCountsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [storageUsed, setStorageUsed] = useState<string | null>(null);
  const [averageImageSizeMB, setAverageImageSizeMB] = useState<number | null>(
    null
  );

  useEffect(() => {
    if (!userId) return;
    const abortController = new AbortController();
    const { signal } = abortController;

    // ONE request for the counts. This used to walk every project's images,
    // one request per project and all projects at once: a user with 361
    // projects sent 361+ requests per visit, nginx's per-address limit
    // (30 r/s, burst 80) answered most with 503, the client retried each up
    // to three times, and the user's own next requests (the project page they
    // clicked into) were rejected with them. The walk's `{ signal }` was also
    // passed as a third argument `getProjectImages` does not take, so leaving
    // the dashboard cancelled nothing. Both calls below carry the signal.
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    // `Promise.resolve().then(...)` turns a call that throws synchronously
    // into a rejection `allSettled` can report, so no path leaves the strip
    // on its loading skeletons.
    const fetchStats = async () => {
      const [countsResult, storageResult] = await Promise.allSettled([
        Promise.resolve().then(() =>
          apiClient.getDashboardStats(startOfToday, { signal })
        ),
        Promise.resolve().then(() => apiClient.getUserStorageStats({ signal })),
      ]);
      if (signal.aborted) return;

      if (countsResult.status === 'fulfilled' && countsResult.value) {
        setCounts(countsResult.value);
        setCountsFailed(false);
      } else {
        logger.error(
          'Error fetching dashboard stats:',
          countsResult.status === 'rejected'
            ? getErrorMessage(countsResult.reason)
            : 'empty answer'
        );
        setCountsFailed(true);
      }

      if (storageResult.status === 'fulfilled' && storageResult.value) {
        const storageStats = storageResult.value;
        setStorageUsed(
          storageStats.totalStorageGB >= 1
            ? `${storageStats.totalStorageGB} GB`
            : `${storageStats.totalStorageMB} MB`
        );
        setAverageImageSizeMB(
          storageStats.totalImages > 0 ? storageStats.averageImageSizeMB : null
        );
      } else {
        logger.error(
          'Error fetching storage stats:',
          storageResult.status === 'rejected'
            ? getErrorMessage(storageResult.reason)
            : 'empty answer'
        );
      }

      setLoading(false);
    };

    fetchStats();

    return () => {
      abortController.abort();
    };
  }, [userId]);

  // A count the server did not answer shows a dash, never a 0 that reads as
  // "you have nothing".
  const countText = (value: number | undefined) =>
    value === undefined ? '—' : String(value);

  const stats = [
    {
      id: 'projects',
      title: t('dashboard.stats.totalProjects'),
      value: countText(counts?.projectCount),
      description: t('dashboard.stats.totalProjectsDesc'),
      icon: <Microscope size={16} />,
    },
    {
      id: 'processed',
      title: t('dashboard.stats.processedImages'),
      value: countText(counts?.processedImageCount),
      description: t('dashboard.stats.processedImagesDesc'),
      icon: <Image size={16} />,
    },
    {
      id: 'today',
      title: t('dashboard.stats.uploadedToday'),
      value: countText(counts?.uploadedSinceCount),
      description: t('dashboard.stats.uploadedTodayDesc'),
      icon: <FileUp size={16} />,
    },
    {
      id: 'storage',
      title: t('dashboard.stats.storageUsed'),
      value: storageUsed ?? '—',
      description:
        averageImageSizeMB === null
          ? t('dashboard.stats.totalSpaceUsed')
          : t('dashboard.stats.averagePerImage', { size: averageImageSizeMB }),
      icon: <HardDrive size={16} />,
    },
  ];

  return (
    <div>
      {/* 2-up on phones. StatsGrid's own `grid-cols-1` is overridden by
          tailwind-merge (last wins within the same utility group). */}
      <StatsGrid className="grid-cols-2">
        {stats.map(stat => (
          <StatCard key={stat.id} {...stat} loading={loading} />
        ))}
      </StatsGrid>
      {!loading && countsFailed && (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
          {t('dashboard.stats.loadFailed')}
        </p>
      )}
    </div>
  );
};

export default StatsOverview;

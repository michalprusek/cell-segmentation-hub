import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';

/**
 * The project's name for the header's breadcrumb, as the video editor shows
 * it; null until it is read (or when reading it failed: the breadcrumb then
 * names the project by its icon and title only). The query key and the
 * entry are the uploader's (`ImageUploader`), so the two share one request.
 */
export function useProjectName(projectId: string): string | null {
  const { data } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => apiClient.getProject(projectId),
    enabled: projectId !== '',
    staleTime: 60_000,
  });
  return data?.name ?? null;
}

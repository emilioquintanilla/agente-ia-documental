import type { SearchFilters } from "@/entities/document/model/types.ts";
import { createSearchController } from "@/features/document-search/search-controller.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

export function useDocumentSearch(apiClient: MaybeClient) {
  const controller = useMemo(
    () => createSearchController(apiClient),
    [apiClient],
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const [filters, setFilters] = useState({
    client: apiClient,
    query: "",
    status: "PROCESSED",
    lifecycleStatus: "ACTIVE",
    mimeType: "",
    source: "",
    sort: "updated_desc",
  });
  const current =
    filters.client === apiClient
      ? filters
      : {
          client: apiClient,
          query: "",
          status: "PROCESSED",
          lifecycleStatus: "ACTIVE",
          mimeType: "",
          source: "",
          sort: "updated_desc",
        };
  useEffect(() => {
    controller.start();
    return () => controller.dispose();
  }, [controller]);
  const buildSearchParams = (overrides: Partial<typeof current> = {}) => {
    const merged = { ...current, ...overrides };
    return {
      query: merged.query,
      status: merged.status,
      lifecycleStatus: merged.lifecycleStatus,
      mimeType: merged.mimeType || undefined,
      source: merged.source || undefined,
      sort: merged.sort,
    };
  };
  return {
    ...state,
    query: current.query,
    status: current.status,
    lifecycleStatus: current.lifecycleStatus,
    mimeType: current.mimeType,
    source: current.source,
    sort: current.sort,
    hasMore: state.documents.length < state.total,
    setQuery: (query: string) => setFilters({ ...current, query }),
    setStatus: (status: string) => setFilters({ ...current, status }),
    setLifecycleStatus: (lifecycleStatus: string) => {
      setFilters({ ...current, lifecycleStatus });
      return controller.runSearch(buildSearchParams({ lifecycleStatus }));
    },
    setMimeType: (mimeType: string) => {
      setFilters({ ...current, mimeType });
      return controller.runSearch(buildSearchParams({ mimeType }));
    },
    setSource: (source: string) => {
      setFilters({ ...current, source });
      return controller.runSearch(buildSearchParams({ source }));
    },
    setSort: (sort: string) => {
      setFilters({ ...current, sort });
      return controller.runSearch(buildSearchParams({ sort }));
    },
    loadMore: () => controller.loadMore(),
    runSearch: (next: SearchFilters = {}) =>
      controller.runSearch({
        ...buildSearchParams(),
        ...next,
      }),
  };
}

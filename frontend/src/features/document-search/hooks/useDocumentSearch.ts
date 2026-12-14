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
          sort: "updated_desc",
        };
  useEffect(() => {
    controller.start();
    return () => controller.dispose();
  }, [controller]);
  return {
    ...state,
    query: current.query,
    status: current.status,
    lifecycleStatus: current.lifecycleStatus,
    sort: current.sort,
    setQuery: (query: string) => setFilters({ ...current, query }),
    setStatus: (status: string) => setFilters({ ...current, status }),
    setLifecycleStatus: (lifecycleStatus: string) => {
      setFilters({ ...current, lifecycleStatus });
      return controller.runSearch({
        query: current.query,
        status: current.status,
        lifecycleStatus,
        sort: current.sort,
      });
    },
    setSort: (sort: string) => {
      setFilters({ ...current, sort });
      return controller.runSearch({
        query: current.query,
        status: current.status,
        lifecycleStatus: current.lifecycleStatus,
        sort,
      });
    },
    runSearch: (next: SearchFilters = {}) =>
      controller.runSearch({
        query: current.query,
        status: current.status,
        lifecycleStatus: current.lifecycleStatus,
        sort: current.sort,
        ...next,
      }),
  };
}

import type {
  DocumentItem,
  SearchFilters,
} from "@/entities/document/model/types.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { toError } from "@/shared/lib/errors.ts";
import { searchDocuments } from "./api/document-search.api.ts";

export function createSearchController(apiClient: MaybeClient) {
  let active = true,
    version = 0;
  let lastFilters: SearchFilters = {
    status: "PROCESSED",
    lifecycleStatus: "ACTIVE",
  };
  let state: {
    documents: DocumentItem[];
    total: number;
    error: string;
    isLoading: boolean;
  } = { documents: [], total: 0, error: "", isLoading: false };
  const listeners = new Set<() => void>();
  function emit(patch: Partial<typeof state>) {
    if (!active) return;
    state = { ...state, ...patch };
    listeners.forEach((notify: () => void) => notify());
  }
  async function runSearch(filters: SearchFilters = {}) {
    if (!active || !apiClient) return;
    const request = ++version;
    lastFilters = { ...filters, offset: 0 };
    emit({ documents: [], total: 0, error: "", isLoading: true });
    try {
      const response = await searchDocuments(apiClient, lastFilters);
      if (active && request === version)
        emit({
          documents: response.items,
          total: response.total,
          isLoading: false,
        });
    } catch (caughtError) {
      const error = toError(caughtError);
      if (active && request === version)
        emit({ error: error.message, isLoading: false });
    }
  }
  async function loadMore() {
    if (!active || !apiClient || state.isLoading) return;
    if (state.documents.length >= state.total) return;
    const request = ++version;
    emit({ error: "", isLoading: true });
    try {
      const response = await searchDocuments(apiClient, {
        ...lastFilters,
        offset: state.documents.length,
      });
      if (active && request === version) {
        const seen = new Set(state.documents.map((doc) => doc.documentId));
        const appended = response.items.filter(
          (doc) => !seen.has(doc.documentId),
        );
        emit({
          documents: [...state.documents, ...appended],
          total: response.total,
          isLoading: false,
        });
      }
    } catch (caughtError) {
      const error = toError(caughtError);
      if (active && request === version)
        emit({ error: error.message, isLoading: false });
    }
  }
  return {
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    getSnapshot: () => state,
    runSearch,
    loadMore,
    start: () => {
      active = true;
      return runSearch({ status: "PROCESSED", lifecycleStatus: "ACTIVE" });
    },
    dispose: () => {
      active = false;
      version += 1;
    },
  };
}

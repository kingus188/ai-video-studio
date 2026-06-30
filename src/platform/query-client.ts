/**
 * TanStack Query client for desktop command calls.
 *
 * Retries are disabled because Tauri command failures usually represent local
 * configuration or bridge state that should be shown immediately.
 */

import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
    },
    mutations: {
      retry: false,
    },
  },
});

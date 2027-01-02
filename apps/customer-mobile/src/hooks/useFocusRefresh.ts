import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";

/**
 * Refreshes screen queries silently once per focus without looping on React Query
 * result-object identity changes, and tracks explicit user pull-to-refresh state
 * separately so background refetches never trap Android's RefreshControl spinner.
 */
export function useFocusRefresh(onRefresh: () => Promise<unknown> | void) {
  const [refreshing, setRefreshing] = useState(false);
  const fnRef = useRef(onRefresh);
  fnRef.current = onRefresh;

  useFocusEffect(
    useCallback(() => {
      void fnRef.current();
    }, [])
  );

  const handlePullRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fnRef.current();
    } finally {
      setRefreshing(false);
    }
  }, []);

  return { refreshing, onRefresh: handlePullRefresh };
}

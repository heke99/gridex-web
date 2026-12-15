import { useEffect, useState } from 'react';
import type { ChargingReadError } from './ChargingPanel';

type Query = { account: string; cursor?: string };
type PageResult<T> = { data: T } | { error: ChargingReadError };
export type ChargingPageRead<T> = (query: Query, signal: AbortSignal) => Promise<PageResult<T>>;

export function useChargingPage<T extends { accountId: string }>(account: string, read: ChargingPageRead<T>, startsOpen = false) {
  const [page, setPage] = useState<{ account: string; query: Query | null; value: PageResult<T> | null }>(() => ({
    account, query: startsOpen ? { account } : null, value: null,
  }));
  const accountChanged = page.account !== account;
  if (accountChanged) setPage({ account, query: startsOpen ? { account } : null, value: null });
  const query = accountChanged ? null : page.query;

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const finish = (value: PageResult<T>) => setPage(current => current.query === query ? { ...current, value } : current);
    const timeout = setTimeout(() => {
      controller.abort();
      finish({ error: 'unavailable' });
    }, 15000);
    void read(query, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      finish('data' in result && result.data.accountId !== query.account ? { error: 'unavailable' } : result);
    }).catch(() => {
      if (!controller.signal.aborted) finish({ error: 'unavailable' });
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [query, read]);

  const loadPage = (cursor?: string) => setPage({ account, query: cursor ? { account, cursor } : { account }, value: null });
  return { query, value: accountChanged ? null : page.value, loadPage };
}

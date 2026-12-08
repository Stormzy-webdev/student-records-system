import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/** Runs an async loader when deps change; exposes data/error/loading/reload. Ignores stale responses. */
export function useAsync(loader, deps) {
  const [state, setState] = useState({ data: undefined, error: undefined, loading: true });
  const requestId = useRef(0);

  const run = useCallback(() => {
    const id = ++requestId.current;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    loader()
      .then((data) => id === requestId.current && setState({ data, error: undefined, loading: false }))
      .catch((error) => id === requestId.current && setState({ data: undefined, error, loading: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(run, [run]);
  return { ...state, reload: run };
}

/** Value that only updates after `delay` ms without changes. */
export function useDebounced(value, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

/** Terms and the business date, loaded once for the whole app. */
export const TermsContext = createContext({ terms: [], businessDate: '' });
export const useTerms = () => useContext(TermsContext);

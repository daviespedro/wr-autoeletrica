import { createContext, useContext, useEffect, useRef } from 'react';

export const UnsavedForms = createContext<Set<symbol> | null>(null);

export function useUnsavedForm() {
  const forms = useContext(UnsavedForms);
  const form = useRef(Symbol());
  useEffect(() => {
    const id = form.current;
    return () => { forms?.delete(id); };
  }, [forms]);
  return (dirty: boolean) => {
    if (dirty) forms?.add(form.current);
    else forms?.delete(form.current);
  };
}

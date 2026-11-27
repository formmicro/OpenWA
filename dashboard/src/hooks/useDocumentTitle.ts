import { useEffect } from 'react';

/**
 * Custom hook to set document title dynamically.
 * Automatically appends " | Bella Mensageria" suffix.
 */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Bella Mensageria`;

    return () => {
      document.title = previousTitle;
    };
  }, [title]);
}

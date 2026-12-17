import { useEffect } from 'react';

const SITE = 'cargopeek';
export const DEFAULT_TITLE = `${SITE} - explore container images`;

// The title of the tab, and so of each entry in the browser's history: what the list
// behind the Back button shows. The name of the view first, then the site, the way a
// tab strip cuts it. Text only, whatever the registry called the image.
export function useDocumentTitle(view: string | null): void {
  useEffect(() => {
    document.title = view ? `${view} - ${SITE}` : DEFAULT_TITLE;
  }, [view]);
}

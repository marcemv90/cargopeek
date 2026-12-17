import { useDocumentTitle } from '../../hooks/useDocumentTitle';

// Sets the title of the tab for as long as it is on the page, for the parts of a page
// that are not a component with a hook of their own (see `useDocumentTitle`).
export function PageTitle({ text }: { text: string | null }) {
  useDocumentTitle(text);
  return null;
}

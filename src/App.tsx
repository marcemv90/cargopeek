import { BookIcon, MarkGithubIcon } from '@primer/octicons-react';
import { Link, Route, Routes } from 'react-router';
import { ThemeMenu } from './components/ui/ThemeMenu';
import { ComparePage } from './pages/ComparePage';
import { Home } from './pages/Home';
import { ImagePage } from './pages/ImagePage';
import { DOCS_URL, SOURCE_URL } from './links';

export function App() {
  return (
    <>
      <header className="site-header">
        <div className="wrap">
          <Link className="brand" to="/"><img src="/favicon.svg" alt="" width={28} height={28} />cargopeek</Link>
          <span className="spacer" />
          <a className="header-link" href={DOCS_URL} target="_blank" rel="noopener noreferrer"><BookIcon size={16} /><span>Docs</span></a>
          <a className="header-link" href={SOURCE_URL} target="_blank" rel="noopener noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub"><MarkGithubIcon size={20} /></a>
          <ThemeMenu />
        </div>
      </header>
      <main className="wrap">
        <Routes>
          <Route path="/image" element={<ImagePage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
    </>
  );
}

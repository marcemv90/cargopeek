import { Link, Route, Routes } from 'react-router';
import { ThemeMenu } from './components/ui/ThemeMenu';
import { ComparePage } from './pages/ComparePage';
import { Home } from './pages/Home';
import { ImagePage } from './pages/ImagePage';

export function App() {
  return (
    <>
      <header className="site-header">
        <div className="wrap">
          <Link className="brand" to="/"><img src="/favicon.svg" alt="" width={28} height={28} />cargopeek</Link>
          <span className="spacer" />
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

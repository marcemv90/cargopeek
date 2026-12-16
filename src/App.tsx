import { PackageIcon } from '@primer/octicons-react';
import { Link, Route, Routes } from 'react-router';
import { ThemeMenu } from './components/ui/ThemeMenu';
import { Home } from './pages/Home';
import { ImagePage } from './pages/ImagePage';

export function App() {
  return (
    <>
      <header className="site-header">
        <div className="wrap">
          <Link className="brand" to="/"><PackageIcon size={28} />cargopeek</Link>
          <span className="spacer" />
          <ThemeMenu />
        </div>
      </header>
      <main className="wrap">
        <Routes>
          <Route path="/image" element={<ImagePage />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
    </>
  );
}

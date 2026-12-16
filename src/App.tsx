import { Link, Route, Routes } from 'react-router';
import { Home } from './pages/Home';
import { ImagePage } from './pages/ImagePage';

export function App() {
  return (
    <>
      <nav className="top"><Link to="/">cargopeek</Link></nav>
      <main>
        <Routes>
          <Route path="/image" element={<ImagePage />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
    </>
  );
}

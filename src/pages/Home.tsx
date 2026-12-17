import { FileDirectoryIcon, GearIcon, StackIcon, TagIcon } from '@primer/octicons-react';
import { SearchForm } from '../components/SearchForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const FEATURES = [
  { icon: <StackIcon size={24} />, title: 'Layers', text: 'See every build step and what it writes: files, directories, deletions and the biggest paths.' },
  { icon: <FileDirectoryIcon size={24} />, title: 'Files', text: 'Browse the final filesystem, see which layer owns each file and preview text files.' },
  { icon: <GearIcon size={24} />, title: 'Config', text: 'Entrypoint, command, user, ports, environment and labels at a glance.' },
  { icon: <TagIcon size={24} />, title: 'Tags', text: 'Filter and sort thousands of tags by version and variant.' },
];

export function Home() {
  useDocumentTitle(null);
  return (
    <>
      <section className="hero">
        <h1>Look inside any public image</h1>
        <p className="muted">Layers, files and configuration, straight from the registry. Nothing to install.</p>
        <SearchForm />
      </section>
      <section className="features">
        {FEATURES.map((f) => (
          <div key={f.title} className="feature">
            {f.icon}
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </div>
        ))}
      </section>
    </>
  );
}

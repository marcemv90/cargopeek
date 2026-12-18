import { ArrowSwitchIcon, EyeIcon, FileDirectoryIcon, GearIcon, ListUnorderedIcon, LockIcon, ShieldIcon, StackIcon, TagIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { SearchForm } from '../components/SearchForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { forgetRecent, readRecent } from '../lib/recent';
import { imageLink } from '../links';

const FEATURES = [
  { icon: <EyeIcon size={24} />, title: 'Overview', text: 'How big the image is, how it starts and what is worth a look: running as root, no healthcheck, an old build, secrets, serious vulnerabilities.' },
  { icon: <StackIcon size={24} />, title: 'Layers', text: 'Every build step with its size, the base images it comes from and what each layer writes.' },
  { icon: <FileDirectoryIcon size={24} />, title: 'Files', text: 'Browse the final filesystem, see which step owns each file, preview text files and follow one path through the layers.' },
  { icon: <ListUnorderedIcon size={24} />, title: 'Packages', text: 'Every installed package and library with its version and license, and an SBOM you can download.' },
  { icon: <ShieldIcon size={24} />, title: 'Vulnerabilities', text: 'Known vulnerabilities in those packages, checked against OSV.dev, with the step that introduced each one.' },
  { icon: <LockIcon size={24} />, title: 'Secrets', text: 'Credentials left in the environment, in the build commands and in the files of any layer, masked.' },
  { icon: <ArrowSwitchIcon size={24} />, title: 'Compare tags', text: 'What changes between two tags: files, variables, packages, vulnerabilities and secrets.' },
  { icon: <GearIcon size={24} />, title: 'Config', text: 'Entrypoint, command, user, ports, labels and every environment variable and the step that set it.' },
  { icon: <TagIcon size={24} />, title: 'Tags', text: 'Filter and sort thousands of tags by version and variant.' },
];

// The images this browser opened last, kept in this browser only.
function Recent() {
  const [list, setList] = useState(readRecent);
  if (list.length === 0) return null;
  return (
    <nav className="recent" aria-label="Recent images">
      <span className="recent-title">Recent</span>
      <ul>
        {list.map((ref) => (
          <li key={ref}><Link to={imageLink(ref)} title={ref}>{ref}</Link></li>
        ))}
      </ul>
      <button type="button" className="btn-link" title="Forget the images listed here. They are kept in this browser only." onClick={() => { forgetRecent(); setList([]); }}>Clear</button>
    </nav>
  );
}

export function Home() {
  useDocumentTitle(null);
  return (
    <>
      <section className="hero">
        <h1>Look inside any container image</h1>
        <p className="muted">Layers, files, packages, vulnerabilities and secrets, straight from the registry. Nothing to install.</p>
        <SearchForm />
        <Recent />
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

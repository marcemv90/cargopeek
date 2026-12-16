import { Link } from 'react-router';
import { SearchForm } from '../components/SearchForm';
import { imageLink } from '../links';

const EXAMPLES = ['nginx', 'python', 'node', 'postgres', 'redis', 'alpine', 'debian', 'ubuntu',
  'code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10'];

export function Home() {
  return (
    <section className="hero">
      <h1>Look inside any public image</h1>
      <p className="muted">Layers, files and configuration, straight from the registry. Nothing to install.</p>
      <SearchForm />
      <div className="examples">
        {EXAMPLES.map((name) => <Link key={name} to={imageLink(name)}>{name}</Link>)}
      </div>
    </section>
  );
}

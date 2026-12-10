import { Link } from 'react-router-dom';
import Logo from '../components/brand/Logo';

export default function NotFoundPage() {
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="text-center">
        <Logo size="lg" />
        <p className="mt-8 text-7xl font-light tabular">404</p>
        <p className="mt-2 text-ink-muted">This page doesn't exist.</p>
        <Link to="/sessions" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-ink hover:bg-accent-hover">
          Back to my sessions
        </Link>
      </div>
    </div>
  );
}

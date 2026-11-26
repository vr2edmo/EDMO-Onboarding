import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/ui/States.tsx';
import { Button } from '../components/ui/Button.tsx';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <EmptyState
        icon={<Compass aria-hidden />}
        title="Page not found"
        description="The link may be out of date."
        action={
          <Link to="/">
            <Button variant="secondary">Go home</Button>
          </Link>
        }
      />
    </div>
  );
}

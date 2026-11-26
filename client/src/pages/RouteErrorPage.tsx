import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { CircleAlert } from 'lucide-react';
import { EmptyState } from '../components/ui/States.tsx';
import { Button } from '../components/ui/Button.tsx';
import { errorMessage } from '../api/client.ts';

/** What a screen shows when it throws while rendering: the problem, and the way out. */
export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : errorMessage(error);
  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <EmptyState
        icon={<CircleAlert aria-hidden />}
        title="This screen hit a problem"
        description={
          <>
            {message}. Reloading usually clears it; if it keeps happening, tell EDMO what you were
            doing.
          </>
        }
        action={
          <>
            <Button variant="secondary" onClick={() => window.location.reload()}>
              Reload
            </Button>
            <Link to="/">
              <Button variant="ghost">Go home</Button>
            </Link>
          </>
        }
      />
    </div>
  );
}

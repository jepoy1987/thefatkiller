import Link from 'next/link';
import { Alert } from '../../components/ui/alert';
import { buttonStyles } from '../../components/ui/button';

export function ReviewNotice() {
  return <Alert variant="warning">Staging review only. This starter content is awaiting professional and owner approval. It is educational, not a prescribed diet, exercise program, or medical advice.</Alert>;
}

export function CurriculumUnavailable() {
  return <div className="grid gap-3">
    <Alert>This review library is not included in your current access. Your existing tracking tools remain available.</Alert>
    <Link href="/settings/billing" className={buttonStyles({ variant: 'outline', className: 'w-fit' })}>View current access</Link>
  </div>;
}

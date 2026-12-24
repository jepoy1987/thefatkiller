import type { Metadata } from 'next';
import { TransformationGallery } from '../../components/transformation-gallery';

export const metadata: Metadata = {
  title: 'Transformations',
  description: 'Explore the TFK transformation gallery and the Lose, Transition and Thrive phases.',
};

export default function TransformationsPage() {
  return (
    <main id="main-content">
      <TransformationGallery standalone />
    </main>
  );
}

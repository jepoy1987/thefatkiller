import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from './icons';
import styles from './transformation-gallery.module.css';

const journeys = [
  { file: 'journey-01.jpg', alt: 'A woman in a white top on the left and a green dress beside a flag on the right.', width: 1536, height: 1536 },
  { file: 'journey-02.jpg', alt: 'A woman in a yellow dress indoors on the left and outdoors beside a tree on the right.', width: 540, height: 540 },
  { file: 'journey-03.jpg', alt: 'A woman in a denim dress on the left and a burgundy dress on the right.', width: 1398, height: 1366 },
  { file: 'journey-04.webp', alt: 'A woman in dark athletic clothing facing the camera on the left and taking a mirror photo on the right.', width: 1254, height: 1261 },
  { file: 'journey-05.jpg', alt: 'A man in a blue shirt outdoors on the left and a gray pullover indoors on the right.', width: 719, height: 704 },
];

export function TransformationGallery({ standalone = false }: { standalone?: boolean } = {}) {
  const Heading = standalone ? 'h1' : 'h2';

  return (
    <section className={styles.gallery} aria-labelledby="journeys-title">
      <div className="container">
        <div className={styles.intro}>
          <div>
            <p className="eyebrow eyebrow--light">TFK transformations</p>
            <Heading id="journeys-title">
              Your goals.<br />Your journey.<br /><em>Your pace.</em>
            </Heading>
          </div>
          <div className={styles.copy}>
            <p>Wherever you’re starting from, <strong>you’re welcome here.</strong> Choose the habits that fit your life and take things at your own pace.</p>
          </div>
        </div>
        <p id="journeys-disclaimer" className={styles.disclaimer}>
          <strong>Transformation Disclaimer:</strong> These photographs document individual experiences of clients from our previous app, before the current TFK app was developed. They are shared with permission and do not demonstrate the effectiveness of the current app or represent guaranteed or typical outcomes.
        </p>
        <div className={styles.grid} role="group" aria-labelledby="journeys-title" aria-describedby="journeys-disclaimer">
          {journeys.map(({ file, width, height, alt }, index) => (
            <figure key={file}>
              <Image
                src={`/transformations/${file}`}
                width={width}
                height={height}
                alt={alt}
                loading={standalone && index === 0 ? 'eager' : 'lazy'}
                sizes={index < 3
                  ? '(max-width: 679px) 100vw, (max-width: 1023px) 50vw, (max-width: 1228px) 33vw, 380px'
                  : '(max-width: 679px) 100vw, (max-width: 1228px) 50vw, 580px'}
              />
              <figcaption>
                <span>Before</span><ArrowRight /><span>After</span>
              </figcaption>
            </figure>
          ))}
        </div>
        <div className={styles.actions}>
          <p>Lose. Transition. Thrive.</p>
          {standalone ? (
            <a className="button" href="https://app.thefatkiller.com">Explore TFK <ArrowUpRight /></a>
          ) : (
            <Link className="button" href="/transformations">View transformations <ArrowRight /></Link>
          )}
        </div>
      </div>
    </section>
  );
}

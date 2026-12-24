import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from './icons';
import styles from './transformation-gallery.module.css';

const journeys = ['01', '02', '03', '04', '05'];

export function TransformationGallery({ standalone = false }: { standalone?: boolean } = {}) {
  const Heading = standalone ? 'h1' : 'h2';

  return (
    <section className={styles.gallery} aria-labelledby="journeys-title">
      <div className="container">
        <div className={styles.intro}>
          <div>
            <p className="eyebrow eyebrow--light">TFK transformations</p>
            <Heading id="journeys-title">
              Real people.<br />Real journeys.<br /><em>Real change.</em>
            </Heading>
          </div>
          <div className={styles.copy}>
            <p>The five journeys in this collection span <strong>4–8 months</strong>. Each person’s experience is different. No specific result is guaranteed.</p>
            <p>Photos coming soon. The panels below are placeholders.</p>
          </div>
        </div>
        <div className={styles.grid}>
          {journeys.map((number, index) => (
            <figure key={number}>
              <div className={styles.art} aria-hidden="true">
                <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" fill="none" stroke="currentColor">
                  {Array.from({ length: 18 }, (_, ring) => (
                    <ellipse key={ring} cx="200" cy="150" rx={74 + ring * 12} ry={46 + ring * 9}
                      transform={`rotate(${index * 38 + ring * 3 - 50} 200 150)`} />
                  ))}
                </svg>
                <span>{number}</span>
              </div>
              <figcaption>
                <span className="sr-only">Journey {number}, photo placeholder. </span>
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

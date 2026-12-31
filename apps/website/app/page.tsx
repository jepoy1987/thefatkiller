import { TransformationGallery } from '../components/transformation-gallery';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { CtaBand } from '../components/cta-band';
import { ArrowRight, ArrowUpRight, Check } from '../components/icons';
import { MedicalNote } from '../components/medical-note';
import { CoachingPreview, GlpPreview, InsightPreview, NutritionPreview, ProgressPreview } from '../components/product-previews';
import { SectionHeading } from '../components/section-heading';

export const metadata: Metadata = {
  title: 'Your wellness. Connected.',
  description: 'Explore TFK’s wellness approach and member tracking tools. Access to workouts, coaching and optional journals depends on membership and service availability.'
};

const programs = [
  ['Lose', 'Set a weight goal and use your meal and water logs to get to know your daily routine.'],
  ['Transition', 'Review your check-ins as your goals change. Choose the habits you want to carry forward.'],
  ['Thrive', 'Keep a weekly rhythm. Look back at your progress and make space for what works in busy weeks.'],
];

export default function HomePage() {
  return (
    <main id="main-content">
      <section className="training">
        <Image src="/strength.jpg" alt="" fill priority sizes="(max-width: 700px) 100vw, 60vw" />
        <div className="container">
          <p className="eyebrow">The TFK wellness journey</p>
          <h1>Your<br />wellness.<br /><em>Connected.</em></h1>
          <p className="training-intro">One platform. One journey. Track nutrition, progress, movement and lifestyle. Explore additional member tools where available; independent medical services and optional supplements remain planned.</p>
          <div className="training-links">
            <a className="button" href="https://app.thefatkiller.com">Open TFK App <ArrowUpRight /></a>
            <a className="button" href="#programs">Find your phase ↓</a>
          </div>
        </div>
      </section>

      <section className="section wellness-overview" aria-labelledby="wellness-title">
        <div className="container">
          <div className="wellness-overview__intro">
            <p className="eyebrow">Your wellness. Connected.</p>
            <h2 id="wellness-title">One journey. More than tracking.</h2>
            <p>TFK is building a broader wellness experience for every phase of your journey. Here is what exists today and what is still being developed.</p>
          </div>
          <div className="wellness-pillars">
            <article className="wellness-pillar"><span>Available now</span><h3>Nutrition &amp; habits</h3><p>Track meals, hydration, routines and daily progress in one place.</p></article>
            <article className="wellness-pillar"><span>Available now</span><h3>Progress &amp; lifestyle</h3><p>Follow your check-ins and weight trends at your own pace.</p></article>
            <article className="wellness-pillar wellness-pillar--planned"><span>Account-dependent</span><h3>Fitness &amp; coaching</h3><p>Workout logging and coaching tools exist in the member app. Coaching requires the appropriate access and an assigned relationship.</p></article>
            <article className="wellness-pillar wellness-pillar--planned"><span>Planned</span><h3>Independent medical care</h3><p>We are preparing a medical services pathway. Eligibility and treatment decisions remain with independent licensed providers.</p></article>
            <article className="wellness-pillar wellness-pillar--planned"><span>Planned</span><h3>Optional supplements</h3><p>A future wellness product offering, separate from coaching and medical care.</p></article>
            <article className="wellness-pillar wellness-pillar--planned"><span>Planned</span><h3>Member experience</h3><p>Membership offers and billing will be announced once plans and services are ready.</p></article>
          </div>
        </div>
      </section>

      <section id="programs" className="container">
        <p className="eyebrow">Lose / Transition / Thrive</p>
        <h2>The TFK approach.</h2><p>These themes describe the planned guided journey. The member curriculum is under professional review and is not yet included in a published membership offer.</p>
        <div className="phases">
          {programs.map(([name, description], index) => (
            <article key={name}>
              <div className="phase-photo">
                <Image src={['/training.jpg', '/flow.jpg', '/trail.jpg'][index]} alt="" fill sizes="(max-width: 700px) 100vw, 390px" />
              </div>
              <span aria-hidden="true">0{index + 1}</span>
              <h3>{name}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
        <Link className="inline-link" href="/features">Explore Features <ArrowRight /></Link>
      </section>

      <TransformationGallery />

      <section className="section section--cream">
        <div className="container split-section">
          <ProgressPreview />
          <div className="split-copy">
            <p className="section-number">01</p>
            <SectionHeading eyebrow="See the whole trend" title="Progress is more than this morning’s number." body="Follow weight and progress over time alongside your check-ins and daily tracking. TFK helps you zoom out and notice the direction—not overreact to one day." />
            <ul className="check-list"><li><Check /> Weight and progress tracking</li><li><Check /> Daily and weekly check-ins</li><li><Check /> TFK Score for a clearer consistency signal</li></ul>
            <Link className="inline-link" href="/features">Explore progress tracking <ArrowRight /></Link>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container split-section split-section--reverse">
          <NutritionPreview />
          <div className="split-copy">
            <p className="section-number">02</p>
            <SectionHeading eyebrow="Track the day" title="Nutrition, water, and habits—kept together." body="Log the daily inputs you care about, keep hydration visible, and track the habits that support your routine without losing sight of the bigger trend." />
            <div className="mini-feature-grid"><div><strong>Daily progress</strong><p>See what you have tracked and what still needs attention today.</p></div><div><strong>Weekly context</strong><p>Use check-ins and your TFK Score to understand what is working.</p></div></div>
          </div>
        </div>
      </section>

      <section className="section section--dark">
        <div className="container split-section">
          <CoachingPreview />
          <div className="split-copy split-copy--light">
            <p className="planned">ACCOUNT-DEPENDENT</p>
            <SectionHeading eyebrow="Member tools" title="Make room for movement and support." body="The member app includes workout logging and coaching tools. Access depends on your membership, role and assigned coaching relationship; this is not a promise of coaching availability." />
            <Link className="inline-link inline-link--light" href="/features">Explore member tools <ArrowRight /></Link>
          </div>
        </div>
      </section>

      <section className="section insights-section">
        <div className="container">
          <SectionHeading align="center" eyebrow="Optional · AI-powered weekly insights" title="Logged patterns, with clear boundaries." body="When enabled and included in your access, AI insights can summarize logged patterns. Review generated content for accuracy. They are not intended for medication guidance, diagnosis, treatment or medical decisions." />
          <div className="insight-stage"><span className="insight-stage__label">LESS GUESSING</span><InsightPreview /><span className="insight-stage__label insight-stage__label--right">MORE CONTEXT</span></div>
        </div>
      </section>

      <section className="section section--cream">
        <div className="container glp-section">
          <div className="split-copy">
            <p className="planned">ACCOUNT-DEPENDENT</p>
            <SectionHeading eyebrow="Optional · GLP-1 journal" title="Tracking—not treatment decisions." body="The optional journal records personal observations when included in your account access. It does not prescribe medication or recommend dose changes. Medication tracking does not replace advice from a qualified healthcare professional." />
            <h3 className="education">Understanding peptides</h3>
            <p>Peptides are short chains of amino acids. GLP-1 is a peptide hormone. Some prescription medicines mimic its activity. Ask a licensed clinician about approved uses, side effects and interactions before considering any treatment.</p>
            <MedicalNote />
          </div>
          <GlpPreview />
        </div>
      </section>

      <div className="container section"><CtaBand /></div>
    </main>
  );
}


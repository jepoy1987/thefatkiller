import Image from 'next/image';
import type { Metadata } from 'next';
import { CtaBand } from '../../components/cta-band';

export const metadata: Metadata = { title: 'About', description: 'The TFK vision: connected wellness across nutrition, movement, lifestyle and independent clinical services.' };

export default function AboutPage() {
  return (
    <main id="main-content">
      <section className="page-hero mission">
        <div className="container page-hero__grid">
          <div>
            <p className="eyebrow">About TFK</p>
            <h1>One journey.<br /><em>Connected.</em></h1>
          </div>
          <p>We’re building TFK around a simple belief: wellness is more than one number or one workout. Our vision is to connect the tools, habits and support people need throughout their wellness journey.</p>
        </div>
      </section>
      <div className="team-photo">
        <Image src="/team.jpg" fill priority sizes="100vw" alt="A group exercising with dumbbells in a fitness studio" />
      </div>
      <section className="section">
        <div className="container prose-grid">
          <p className="prose-grid__lead">Lose.<br />Transition.<br />Thrive.</p>
          <div>
            <h2>A plan for everyday life</h2>
            <p>TFK keeps nutrition, water, habits, check-ins, weight, and progress together in the Today Dashboard so the product reflects what is actually happening.</p>
            <h2>Current scope and future direction</h2>
            <p>Today, TFK focuses on daily tracking and progress. The member app also includes account-dependent workout, coaching and optional journal tools; AI tools require a configured service. Independent medical services and optional supplements remain planned. Published membership offers and guided curriculum are not finalized.</p>
            <h2>Encouragement with context</h2>
            <p>We avoid shame, dramatic promises, specific weight-loss promises, and all-or-nothing scoring. Medical and medication decisions belong with qualified healthcare professionals.</p>
          </div>
        </div>
      </section>
      <div className="container section section--topless">
        <CtaBand />
      </div>
    </main>
  );
}


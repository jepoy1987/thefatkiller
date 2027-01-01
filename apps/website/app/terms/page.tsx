import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Terms', description: 'Preliminary terms for using TFK.' };

export default function TermsPage() {
  return (
    <main id="main-content">
      <section className="legal-hero terms">
        <div className="container">
          <p className="eyebrow">Legal</p>
          <h1>Terms</h1>
          <p>Last updated: September 16, 2026</p>
        </div>
      </section>
      <div className="container reading">
        <nav aria-label="On this page">
          <a href="#educational-and-tracking-tool"><span>01</span>Educational and tracking tool</a>
          <a href="#your-account"><span>02</span>Your account</a>
          <a href="#pricing-coming-soon"><span>03</span>Pricing coming soon</a>
          <a href="#future-expansion"><span>04</span>Optional member tools</a>
          <a href="#questions"><span>05</span>Questions</a>
        </nav>
        <article className="legal-copy">
          <p className="legal-intro">These preliminary terms outline the intended boundaries of TFK while the complete terms of service are being prepared.</p>
          <h2 id="educational-and-tracking-tool">Educational and tracking tool</h2>
          <p>TFK helps you record information, review patterns, and organize personal health actions. TFK does not provide medical diagnosis. Medication tracking does not replace advice from a qualified healthcare professional. AI insights are not intended for medication or medical decisions, and TFK does not promise specific weight-loss results.</p>
          <h2 id="your-account">Your account</h2>
          <p>You are responsible for keeping your account access secure and for providing accurate information when you use the service. Do not use TFK for unlawful activity or attempt to interfere with the product or other accounts.</p>
          <h2 id="pricing-coming-soon">Pricing coming soon</h2>
          <p>The product includes a subscription foundation, but public plans, prices, billing terms, and checkout are not finalized or live. Complete terms will be provided before billing begins.</p>
          <h2 id="future-expansion">Optional member tools</h2>
          <p>Access to workout and training tools, GLP-1 journaling, coaching and AI insights depends on account access, appropriate roles, assigned relationships and configured services. AI estimates and summaries may be inaccurate; review them before use. The guided curriculum remains subject to professional review. Independent medical services and optional supplements are planned, not current offers.</p>
          <h2 id="questions">Questions</h2>
          <p>For questions about these preliminary terms, email <a href="mailto:support@thefatkiller.com">support@thefatkiller.com</a>.</p>
          <aside>This page is an early product notice and not the final terms of service. Complete terms will be reviewed and published before launch.</aside>
        </article>
      </div>
    </main>
  );
}


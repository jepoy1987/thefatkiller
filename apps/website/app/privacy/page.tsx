import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy', description: 'TFK privacy information.' };

export default function PrivacyPage() {
  return (
    <main id="main-content">
      <section className="legal-hero privacy">
        <div className="container">
          <p className="eyebrow">Legal</p>
          <h1>Privacy</h1>
          <p>Last updated: September 16, 2026</p>
        </div>
      </section>
      <div className="container reading">
        <nav aria-label="On this page">
          <a href="#information-you-choose-to-provide"><span>01</span>Information you choose to provide</a>
          <a href="#how-information-supports-the-product"><span>02</span>How information supports the product</a>
          <a href="#future-expansion"><span>03</span>Optional member tools</a>
          <a href="#your-choices"><span>04</span>Your choices</a>
          <a href="#questions"><span>05</span>Questions</a>
        </nav>
        <article className="legal-copy">
          <p className="legal-intro">We’re designing TFK to handle personal information thoughtfully. This preliminary notice explains the principles guiding the product while our complete privacy policy is being finalized.</p>
          <h2 id="information-you-choose-to-provide">Information you choose to provide</h2>
          <p>TFK may store account details and entries you add through the current MVP, such as weight and progress information, nutrition, water, habits, and daily or weekly check-ins.</p>
          <h2 id="how-information-supports-the-product">How information supports the product</h2>
          <p>Your information is used to provide the features you request, keep your history available, support your account, and improve reliability. TFK does not present tracked information as a medical diagnosis or prescription.</p>
          <h2 id="future-expansion">Optional member tools</h2>
          <p>Depending on your account access and the tools you use, TFK may also process privately submitted progress photos, workout history, coaching notes and messages, and optional medication journal observations. Assigned coaching relationships and available sharing settings govern which information is intended to be shared.</p>
          <p>When AI features are configured and you request an analysis, meal images or selected activity summaries may be processed by an external AI service to return editable estimates or educational summaries. Generated content may be inaccurate. Review it before saving or relying on it.</p>
          <h2 id="your-choices">Your choices</h2>
          <p>You choose what information to record and which optional tools to use. Account settings include a deletion-request tool; processing and retention arrangements, including photo cleanup and backup handling, must be confirmed in the final notice before commercial launch.</p>
          <h2 id="questions">Questions</h2>
          <p>For privacy questions, email <a href="mailto:support@thefatkiller.com">support@thefatkiller.com</a>.</p>
          <aside>This page is a product-stage notice, not the final privacy policy. A complete policy will be reviewed and published before launch.</aside>
        </article>
      </div>
    </main>
  );
}


import type { Metadata } from 'next';
import { ArrowUpRight } from '../../components/icons';

export const metadata: Metadata = { title: 'Contact', description: 'Contact The Fat Killer team for product help or general questions.' };

export default function ContactPage() {
  return (
    <main id="main-content">
      <section className="page-hero contact-hero">
        <div className="container page-hero__grid">
          <div>
            <p className="eyebrow">Contact</p>
            <h1>Get in <em>touch.</em></h1>
          </div>
          <p>Questions about your account, the product, or a potential partnership? Choose an address below. Please leave medical details out of your email.</p>
        </div>
      </section>
      <section className="section contact-options">
        <div className="container contact-grid">
          <a href="mailto:support@thefatkiller.com"><span>01 / Product & account help</span><h2>support@thefatkiller.com</h2>
          <p>For using TFK, account access, and plan questions.</p>
          <ArrowUpRight /></a>
          <a href="mailto:hello@thefatkiller.com"><span>02 / General enquiries</span><h2>hello@thefatkiller.com</h2>
          <p>For company, press, and partnership conversations.</p>
          <ArrowUpRight /></a>
        </div>
        <a className="container inline-link" href="/help">Browse the Help Center →</a>
      </section>
    </main>
  );
}

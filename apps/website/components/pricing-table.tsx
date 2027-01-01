import Link from 'next/link';
import { ArrowUpRight, Check } from './icons';

export function PricingTable() {
  return (
    <div>
      <p className="draft-price-note" role="note"><strong>Pricing coming soon</strong> · Public plans, prices, billing terms, and checkout are not finalized or live.</p>
      <div className="pricing-grid">
        <article className="price-card price-card--popular">
          <p className="popular-label">Available now</p>
          <div className="price-card__top"><h2>TFK App</h2><p>Open TFK to see the tools available to your account.</p></div>
          <a className="button button--full" href="https://app.thefatkiller.com">Open TFK App <ArrowUpRight /></a>
          <div className="price-card__features"><p>Current product scope</p><ul>{['Today Dashboard', 'Weight and progress tracking', 'Nutrition, water, and habits', 'Daily and weekly check-ins', 'TFK Score'].map((feature) => <li key={feature}><Check /> {feature}</li>)}</ul></div>
        </article>
        <article className="price-card">
          <p className="popular-label">Coming Soon</p>
          <div className="price-card__top"><h2>Pricing details</h2><p>TFK includes a subscription foundation, but no public plan structure or price is approved here.</p></div>
          <Link className="button button--full button--outline" href="/contact">Contact TFK <ArrowUpRight /></Link>
          <div className="price-card__features"><p>Still to be confirmed</p><ul>{['Plan names and tiers', 'Monthly or annual prices', 'Billing and cancellation terms', 'Checkout availability'].map((item) => <li key={item}><span aria-hidden="true">—</span> {item}</li>)}</ul></div>
        </article>
        <article className="price-card">
          <p className="popular-label">Account-dependent</p>
          <div className="price-card__top"><h2>Additional member tools</h2><p>Availability depends on membership, assigned relationships, role and service configuration. No final plan inclusions are approved.</p></div>
          <Link className="button button--full button--outline" href="/features">Explore Features</Link>
          <div className="price-card__features"><p>Subject to access and availability</p><ul>{['GLP-1 journal', 'Coaching platform', 'Workout and training system', 'AI-powered weekly insights'].map((feature) => <li key={feature}><span aria-hidden="true">—</span> {feature}</li>)}</ul></div>
        </article>
      </div>
    </div>
  );
}


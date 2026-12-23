import type { Metadata } from 'next';
import Image from 'next/image';

export const metadata: Metadata = {
  title: 'Journal',
  description: 'Planned educational articles about daily progress, nutrition, habits, check-ins, and future TFK topics.',
};

const posts = [
  { category: 'Progress', title: 'The weekly check-in that actually helps', summary: 'A short review can reveal more than a perfect spreadsheet. Here’s what to notice before planning the next week.', time: '6 min', photo: '/stride.jpg', featured: true },
  { category: 'Nutrition', title: 'Protein targets without making food miserable', summary: 'A flexible way to make protein more visible while leaving room for meals you genuinely enjoy.', time: '5 min', photo: '/fuel.jpg' },
  { category: 'Future topic · GLP-1', title: 'What to discuss during a GLP-1 journey', summary: 'General educational prompts to discuss with a qualified healthcare professional—not medication guidance.', time: '7 min', photo: '/rest.jpg' },
  { category: 'Future topic · Training', title: 'Short workouts still count', summary: 'A planned educational article about adapting training expectations when time and energy are limited.', time: '4 min', photo: '/lift.jpg' },
  { category: 'Mindset', title: 'The scale moved up. Now what?', summary: 'How to pause, add context, and choose a measured next action instead of reacting to one number.', time: '5 min', photo: '/flow.jpg' },
  { category: 'Nutrition', title: 'Design your easiest healthy breakfast', summary: 'Use fewer decisions, a repeatable template, and ingredients you already like.', time: '4 min', photo: '/bowl.jpg' },
];

export default function BlogPage() {
  return (
    <main id="main-content">
      <section className="page-hero journal-hero"><div className="container page-hero__grid"><div><p className="eyebrow">Fitness &amp; wellness</p><h1>The <em>journal.</em></h1></div><div><p>Planned, educational reads about building consistency—without perfectionism, scare tactics, or promises of specific results.</p><span className="draft-label">Planned editorial content</span></div></div></section>
      <section className="section blog-section"><div className="container">
        <div className="blog-topics" aria-label="Article topics"><span>Topics:</span><ul>{['Progress', 'Nutrition', 'Habits', 'Check-ins', 'Future topics'].map((item) => <li key={item}>{item}</li>)}</ul></div>
        <div className="post-grid">
          {posts.map((post, index) => <article className={`post-card${post.featured ? ' post-card--featured' : ''}`} key={post.title}><div className="post-card__art" aria-hidden="true"><span>{String(index + 1).padStart(2, '0')}</span><Image alt="" src={post.photo} fill sizes="(max-width: 760px) 100vw, 590px" /></div><div className="post-card__content"><div className="post-meta"><span>{post.category}</span><small>{post.time} read</small></div><h2>{post.title}</h2><p>{post.summary}</p><span className="post-soon">Article coming soon</span></div></article>)}
        </div>
        <aside className="editorial-note"><span>+</span><div><strong>Peptides and GLP-1</strong><p>Peptides are short chains of amino acids. GLP-1 is a peptide hormone that helps regulate blood sugar. Some prescription medicines mimic its activity.</p><p>TFK will share general educational information—not diagnosis, prescribing, dosing, medication-switching advice, or medical decisions. Talk with a qualified healthcare professional about your care.</p></div></aside>
      </div></section>
    </main>
  );
}

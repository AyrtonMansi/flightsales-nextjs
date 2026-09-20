import Link from 'next/link';
import { Icons } from './Icons';
const types = [
  ['Single engine', 'Single Engine Piston', 'Everyday adventure'],
  ['Multi engine', 'Multi Engine Piston', 'More possibilities'],
  ['Turboprop', 'Turboprop', 'Go further'],
  ['Jets', 'Light Jet,Midsize Jet,Heavy Jet', 'Above and beyond'],
  ['Helicopters', 'Helicopter', 'A different perspective'],
  ['Light sport', 'LSA', 'The freedom of flight'],
];
export default function HomeDiscovery() {
  return (
    <section className="fs-discovery">
      <div className="fs-container">
        <div className="fs-section-header">
          <div>
            <p className="fs-eyebrow">Find your kind of flying</p>
            <h2 className="fs-section-title">Explore by aircraft type</h2>
          </div>
          <Link href="/buy" className="fs-text-link">
            All aircraft {Icons.arrowRight}
          </Link>
        </div>
        <div className="fs-category-grid">
          {types.map(([label, category, detail], i) => (
            <Link
              className="fs-category-card"
              href={`/buy?cat=${encodeURIComponent(category)}`}
              key={label}
            >
              <div className="fs-category-card-top">
                <span>0{i + 1}</span>
                {Icons.arrowRight}
              </div>
              <span className="fs-category-symbol" aria-hidden="true">
                {Icons.plane}
              </span>
              <h3>{label}</h3>
              <p>{detail}</p>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

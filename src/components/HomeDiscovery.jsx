import Link from 'next/link';
import { Icons } from './Icons';
import { TYPE_ICONS } from './HomeTypeRow';
import { typePath } from '../lib/aircraftTypes';

// Six most-searched aircraft types. Each tile opens that type's landing
// page (/aircraft/type/...) and carries its own silhouette.
const types = [
  ['Single engine', 'single-engine-piston', 'Single Engine Piston', 'Trainers and tourers'],
  ['Multi engine', 'multi-engine-piston', 'Multi Engine Piston', 'Twins for range and payload'],
  ['Turboprop', 'turboprop', 'Turboprop', 'Turbine reliability'],
  ['Jets', 'jets', 'Light Jet', 'Light to heavy business jets'],
  ['Helicopters', 'helicopter', 'Helicopter', 'Piston and turbine rotorcraft'],
  ['Light sport', 'lsa', 'LSA', 'Economical two-seaters'],
];

export default function HomeDiscovery() {
  return (
    <section className="fs-discovery" aria-labelledby="discovery-heading">
      <div className="fs-container">
        <div className="fs-section-header">
          <div>
            <p className="fs-eyebrow">Find your kind of flying</p>
            <h2 id="discovery-heading" className="fs-section-title">Explore by aircraft type</h2>
          </div>
          <Link href="/buy" className="fs-text-link">
            All aircraft {Icons.arrowRight}
          </Link>
        </div>
        <div className="fs-category-grid">
          {types.map(([label, slug, category, detail]) => (
            <Link prefetch={false} className="fs-category-card" href={typePath(slug)} key={slug}>
              <span className="fs-category-symbol" aria-hidden="true">
                {TYPE_ICONS[category] || Icons.plane}
              </span>
              <span className="fs-category-card-copy">
                <h3>{label}</h3>
                <p>{detail}</p>
              </span>
              <span className="fs-category-card-arrow" aria-hidden="true">{Icons.arrowRight}</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

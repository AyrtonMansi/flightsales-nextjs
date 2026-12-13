'use client';

// Miniature aircraft profiles. Keep each recognisable at the 34 px phone size.
// The light-blue infill picks out glazing, engines and the near wing.
const sky = 'var(--fs-aircraft-detail, #57b8ed)';
const glass = 'var(--fs-aircraft-glass, #e5f6ff)';

function profile(shape) {
  return <svg viewBox="0 0 64 48" fill="currentColor" aria-hidden="true"
    strokeLinecap="round" strokeLinejoin="round">{shape}</svg>;
}

const single = profile(<>
  <path d="M5 13h5l7 10 13-1 6-6h9l5 7 7 1 1 5-8 2H33L9 26l-6-1 1-2h4z"/>
  <path fill={glass} d="M36 19h6v5h-9zm8 0h1l4 5h-5z"/>
  <path d="M20 16l29-2 2 3-4 2H24z" fill={sky}/>
  <path d="M28 18l11 12-3 6m17-6v5m5-16v15" stroke="currentColor" strokeWidth="2.1" fill="none"/>
  <path d="M40 28l-11-9" stroke={sky} strokeWidth="2"/>
  <circle cx="36" cy="36" r="3"/><circle cx="53" cy="36" r="2.3"/>
</>);

const twin = profile(<>
  <path d="M31 3h3l3 12-2 4H22l-2-3zM23 29h13l1 4-3 12h-3L20 32z" fill={sky}/>
  <path d="M9 16h4l5 6 20-3q9-1 17 3 5 2 0 4-8 4-17 3l-20-3-5 6H9l2-7-7-1 7-1z"/>
  <path d="M28 12l5-3h10v7H33zM28 36l5 3h10v-7H33z"/>
  <path d="M46 6v13m0 10v13" stroke="currentColor" strokeWidth="2.3"/>
  <path fill={glass} d="M44 21l5 1v4l-5 1 1-3zM40 21h2v6h-2z"/>
</>);

const turbine = profile(<>
  <path d="M4 8h8l10 13 21-1 6 4 9 2v4l-13 2H27q-7-1-12-6l-5-1z"/>
  <path d="M3 8h17l-3 3H4zM28 30l-14 8h10l17-8z" fill={sky}/>
  <path d="M59 17v22" stroke="currentColor" strokeWidth="2.5"/>
  <path fill={glass} d="M41 22h3l5 4h-8z"/>
  {[22,27,32,37].map(x=><rect key={x} x={x} y="23.5" width="2.5" height="3.5" rx="1" fill={glass}/>)}
</>);

const jet = profile(<>
  <path d="M4 11h6l14 11 21-1q5 0 10 4l6 3q-1 3-11 3H28L10 26z"/>
  <path d="M5 23h12l4 3H9zM12 38l17-11h14L19 38z" fill={sky}/>
  <path d="M11 20h14v6H11l-4-3z" stroke={glass} strokeWidth="1.4"/>
  <path d="M47 23h3l5 3h-8z" fill={glass}/>
  {[29,34,39].map(x=><circle key={x} cx={x} cy="25" r="1.45" fill={glass}/>)}
</>);

const helicopter = profile(<>
  <path d="M5 13h4l4 8 15 1 5-5h12q9 0 15 11c1 5-7 6-15 6H35l-10-8-18-2z"/>
  <path d="M38 12v6m-24-6h45M36 33l-3 6m17-6 2 6m-27 0h29l4-2" fill="none" stroke="currentColor" strokeWidth="2.5"/>
  <path fill={sky} d="M45 20q8 0 12 9H45zM35 20h7v9H32v-5z"/>
  <circle cx="9" cy="23" r="6" fill="none" stroke={sky} strokeWidth="2.4"/>
  <circle cx="9" cy="23" r="1.8"/>
</>);

const sport = profile(<>
  <path d="M4 16h5l8 8 10 1c4-11 18-12 23 0l8 1v4q-11 4-25 2L8 26l-6-1 1-2h4z"/>
  <path d="M30 25q7-14 17 0z" fill={sky}/>
  <path d="M29 29l-14 6h13l14-6z" fill={sky}/>
  <path d="M59 20v16m-9-4 2 5m-16-5-2 5" stroke="currentColor" strokeWidth="2"/>
  <circle cx="34" cy="38" r="2.7"/><circle cx="52" cy="38" r="2.1"/>
</>);

const glider = profile(<>
  <path d="M30 2h3l5 18v8l-5 18h-3l1-19v-6z" fill={sky}/>
  <path d="M5 16h4l5 6 24-2q15-1 20 4-5 5-20 4l-24-2-5 6H5l3-8z"/>
  <path d="M42 22q8-1 12 2-4 3-12 2z" fill={sky}/>
</>);
const gyro = profile(<>
  <path d="M7 19h4l8 10h12l4-9q13-2 19 10c1 5-17 5-24 3L9 31z"/>
  <path d="M11 12l45-3m-24 2 4 12m-12-5v17m10-2-4 6m17-6 2 6" stroke="currentColor" strokeWidth="2.5"/>
  <path d="M38 22q9 0 13 7H38z" fill={sky}/>
  <circle cx="30" cy="39" r="3"/><circle cx="49" cy="39" r="2.3"/>
</>);
const drone = profile(<>
  <path d="M12 11l40 26M12 37l40-26" stroke="currentColor" strokeWidth="4"/>
  <rect x="24" y="13" width="16" height="22" rx="6"/>
  <rect x="28" y="16" width="8" height="6" rx="2" fill={sky}/>
  {[[12,11],[52,11],[12,37],[52,37]].map(([x,y])=><circle key={x+'-'+y} cx={x} cy={y} r="8" fill="none" stroke={sky} strokeWidth="3"/>)}
</>);

export const TYPES = [
  {value:'Single Engine Piston',label:'Single piston',icon:single},
  {value:'Multi Engine Piston',label:'Twin piston',icon:twin},
  {value:'Turboprop',label:'Turboprop',icon:turbine},
  {value:'Light Jet',label:'Jet',icon:jet},
  {value:'Helicopter',label:'Helicopter',icon:helicopter},
  {value:'LSA',label:'LSA',icon:sport},
  {value:'Glider',label:'Glider',icon:glider},
  {value:'Gyrocopter',label:'Gyro',icon:gyro},
  {value:'Drone & eVTOL',label:'Drone',icon:drone},
];

// Silhouette for a category value, e.g. TYPE_ICONS['Helicopter'].
export const TYPE_ICONS = Object.fromEntries(TYPES.map((t) => [t.value, t.icon]));

export default function HomeTypeRow({ activeType, onPick }) {
  return (
    <div className="fs-type-row-wrap" role="group" aria-label="Browse by aircraft type">
      <div className="fs-type-row">
        <div className="fs-type-row-inner">
          {TYPES.map(t => {
            const active = activeType === t.value;
            return (
              <button
                key={t.value}
                type="button"
                className={`fs-type-tile${active ? ' on' : ''}`}
                onClick={() => onPick(t.value)}
                aria-pressed={active}
              >
                <span className="fs-type-tile-icon">{t.icon}</span>
                <span className="fs-type-tile-label">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {/* Scroll hint — lives OUTSIDE the scroll container so it stays
          fixed in place while the silhouettes scroll horizontally. */}
      <div className="fs-type-row-scrollhint" aria-hidden="true" />
    </div>
  );
}

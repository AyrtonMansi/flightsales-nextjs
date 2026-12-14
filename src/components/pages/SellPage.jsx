'use client';
import { useState, useRef, useEffect } from 'react';
import { Icons } from '../Icons';
import { submitAircraft } from '../../lib/hooks/listings';
import { track } from '../../lib/analytics';
import { MANUFACTURERS, CATEGORIES, STATES, CONDITIONS } from '../../lib/constants';
import EmailVerifyGate, { isVerified } from '../EmailVerifyGate';
import PhotoReorder from '../PhotoReorder';
import MakeModelPicker from '../sell/MakeModelPicker';
import { modelToFormFields, getSeedCatalogue } from '../../lib/aircraftCatalogue';
import AbnVerifyCard from '../dealer/AbnVerifyCard';
import { calculateListingFee, fmtAud } from '../../lib/pricing';
import { processImages } from '../../lib/imageProcessing';
import SellerWelcome from '../sell/SellerWelcome';
import HeroCropper from '../sell/HeroCropper';

function australianRegistration(input) {
  const match = /^(?:VH[ -]?)?([A-Z0-9]{3})$/.exec(input.trim().toUpperCase());
  return match ? 'VH-' + match[1] : '';
}

const SellPage = ({ user, setPage }) => {
  // Hooks first — must run on every render in the same order regardless of
  // auth state. The signed-out gate below renders conditionally AFTER all
  // hooks have been declared (Rules of Hooks).
  const [step, setStep] = useState(1);
  const stepHeadingRef = useRef(null);
  useEffect(() => { if (step > 1) stepHeadingRef.current?.focus(); }, [step]);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [uploadedImages, setUploadedImages] = useState([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [progress, setProgress] = useState('');
  const [photoError, setPhotoError] = useState('');
  const files = useRef(new Map());
  const submission = useRef({});
  useEffect(() => {
    const local = files.current;
    return () => { for (const url of local.keys()) URL.revokeObjectURL(url); };
  }, []);
  const preparePreview = file => {
    const url = URL.createObjectURL(file);
    files.current.set(url, { file });
    return url;
  };
  const discardPreview = url => {
    files.current.delete(url);
    URL.revokeObjectURL(url);
  };
  const [crop, setCrop] = useState(null);
  const croppingUrl = crop?.url;
  const fileInputRef = useRef(null);
  // When the user opens the catalogue picker, hide the legacy free-text
  // make/model selects. They can still bail back via "enter manually".
  const [useCataloguePicker, setUseCataloguePicker] = useState(true);
  const [customMake,setCustomMake] = useState(false);
  const [formData, setFormData] = useState({
    manufacturer: '',
    model: '',
    model_slug: '',         // links to aircraft_models when picked from the catalogue
    year: '',
    category: '',
    seats: '',
    mtow: '',
    rego: '',
    condition: 'Pre-Owned',
    price: '',
    state: '',
    city: '',
    ttaf: '',
    eng_hours: '',
    eng_tbo: '',
    engineType: '',
    propeller: '',
    avionics: '',
    description: ''
  });
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState(null);
  const [registerDate, setRegisterDate] = useState('');
  const suggestions = useRef({});
  const requestRef = useRef(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const [showManualForm, setShowManualForm] = useState(false);
  const [errors, setErrors] = useState([]);

  // Stripe not yet wired — every new listing is Basic until payment is integrated.
  const selectedPlan = 'Basic';

  // ABN gate — business accounts must ABN-verify before they can list.
  // Private sellers are unaffected (a personal sale doesn't require an ABN).
  // Private/admin accounts skip this entirely. We render the verify card
  // INLINE so the user stays on /sell — after a successful verify, the
  // AbnVerifyCard reloads the page and they land right back here ready
  // to list.
  if (user && user.account_type === 'business' && !user.abn_verified_at && user.role !== 'admin') {
    return (
      <>
        <div className="fs-about-hero">
          <div className="fs-container">
            <h1 style={{ fontSize: 44 }}>
              Verify your business first
            </h1>
            <p style={{ color: 'var(--fs-ink-3)', marginTop: 8, fontSize: 16 }}>
              Business accounts need an active ABN before listing. Takes ~5 seconds.
            </p>
          </div>
        </div>
        <section className="fs-section">
          <div className="fs-container" style={{ maxWidth: 720, margin: '0 auto' }}>
            <AbnVerifyCard user={user} />
            <p style={{ fontSize: 13, color: 'var(--fs-ink-3)', marginTop: 16, textAlign: 'center' }}>
              Once your ABN verifies, this page will reload and you can list immediately.
            </p>
          </div>
        </section>
      </>
    );
  }

  // Signed-out introduction retains the existing authenticated listing wizard.
  if (!user) return <SellerWelcome />;

  const lookupCASA = async () => {
    const rego = australianRegistration(formData.rego);
    if (!rego || isLookingUp) return;
    const controller = new AbortController();
    requestRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 6500);
    setIsLookingUp(true);
    setLookupError(null);
    try {
      const response = await fetch('/api/casa-lookup?rego=' + rego, {signal:controller.signal});
      const data = await response.json();
      if (requestRef.current !== controller) return;
      if (!response.ok || data.registration !== rego) {
        setLookupError(response.status === 404 ? 'No match in the register. Check the rego or enter the details below.' :
          'The register is unavailable. Try again or enter the details below.');
        setShowManualForm(true);
        return;
      }
      const proposed = {};
      if (data.manufacturer) proposed.manufacturer = data.manufacturer;
      if (data.model) proposed.model = data.model;
      if (data.year) proposed.year = String(data.year);
      if (CATEGORIES.includes(data.category)) proposed.category = data.category;
      if (data.mtow_kg) proposed.mtow = String(data.mtow_kg);
      const conflicts = Object.keys(proposed).some(k => formData[k] && formData[k] !== proposed[k]);
      if (conflicts && !window.confirm('Replace the matching aircraft fields with CASA suggestions?')) return;
      suggestions.current = proposed;
      setFormData(previous => ({...previous, ...proposed, rego, model_slug:''}));
      setUseCataloguePicker(false);
      setCustomMake(!MANUFACTURERS.includes(data.manufacturer));
      setRegisterDate(data.date);
      setShowManualForm(true);
    } catch {
      if (requestRef.current !== controller) return;
      setLookupError('We couldn’t check the register. Try again or enter the details below.');
      setShowManualForm(true);
    } finally {
      clearTimeout(timeout);
      if (requestRef.current === controller) {
        setIsLookingUp(false);
        requestRef.current = null;
      }
    }
  };

  const handleInputChange = (field, value) => {
    // An in-flight response cannot overwrite a newer manual correction.
    if (requestRef.current) {
      requestRef.current.abort();
      requestRef.current = null;
      setIsLookingUp(false);
    }
    const changes = {[field]: value};
    if (field === 'rego') {
      setLookupError(null);
      setRegisterDate('');
      for (const [key, original] of Object.entries(suggestions.current)) {
        if (formData[key] === original) changes[key] = '';
      }
      suggestions.current = {};
    } else {
      delete suggestions.current[field];
      if (field === 'manufacturer' || field === 'model') changes.model_slug = '';
    }
    setFormData(prev => ({ ...prev, ...changes }));
  };

  const handleRegoKey = (event) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      lookupCASA();
    }
  };

  const validateStep1 = () => {
    const errors = [];
    if (!formData.manufacturer.trim()) errors.push('Manufacturer is required');
    if (!formData.model.trim()) errors.push('Model is required');
    if (!formData.year) errors.push('Year is required');
    else if (!Number.isInteger(Number(formData.year)) || Number(formData.year) < 1900 || Number(formData.year) > new Date().getFullYear() + 1) errors.push('Enter a valid aircraft year');
    if (!formData.category) errors.push('Category is required');
    if (!formData.rego) errors.push('Registration is required');
    if (!formData.condition) errors.push('Condition is required');
    if (!formData.price) errors.push('Price is required');
    else if (!Number.isSafeInteger(Number(formData.price)) || Number(formData.price) > 2147483647 || Number(formData.price) < 0) errors.push('Enter a valid asking price');
    if (!formData.state) errors.push('Location is required');
    return errors;
  };

  const validateStep2 = () => {
    const errors = [];
    if (!formData.ttaf) errors.push('Total Time Airframe is required');
    if (!formData.eng_hours) errors.push('Engine Hours is required');
    if ([formData.ttaf, formData.eng_hours].some(value => value && (!Number.isFinite(Number(value)) || Number(value) < 0))) errors.push('Hours must be zero or more');
    for (const [value, label, maximum] of [[formData.mtow,'Maximum take-off weight',999999],[formData.seats,'Seating capacity',1000]]) {
      if (value && (!Number.isInteger(Number(value)) || Number(value)<1 || Number(value)>maximum)) {
        errors.push(label + ' must be a whole number from 1 to ' + maximum.toLocaleString('en-AU'));
      }
    }
    if (!formData.description.trim()) errors.push('Description is required');
    return errors;
  };

  const handleContinue = (nextStep, validateFn) => {
    const validationErrors = validateFn();
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      window.scrollTo(0, 0);
    } else {
      setErrors([]);
      setStep(nextStep);
      window.scrollTo(0, 0);
    }
  };

  return (
    <>
      <div className="fs-about-hero fs-sell-hero">
        <div className="fs-container">
          <h1 style={{ fontSize: 44 }}>Sell Your Aircraft</h1>
          <p style={{ color: "var(--fs-ink-3)", marginTop: 8, fontSize: 16 }}>Show buyers the details that matter, from specifications to clear aircraft photos.</p>
        </div>
      </div>
      <section className="fs-section">
        <div className="fs-container" style={{ maxWidth: 700, margin: "0 auto" }}>
          {/* Unverified users used to only find out at the final "Submit"
              click on step 3 — after filling every field and uploading
              photos. Gating here surfaces it before they invest any time. */}
          <EmailVerifyGate user={user}>
          {/* Progress — segments + step labels so users see the journey */}
          <div className="fs-sell-progress">
            {[
              { num: 1, label: 'Details' },
              { num: 2, label: 'Specs' },
              { num: 3, label: 'Photos' },
            ].map(s => {
              const done = s.num < step;
              const active = s.num === step;
              return (
                <div key={s.num} className={`fs-sell-progress-step${done ? ' done' : ''}${active ? ' active' : ''}`}>
                  <div className="fs-sell-progress-bar" />
                  <div className="fs-sell-progress-label">
                    <span className="fs-sell-progress-num">{s.num}.</span> {s.label}
                  </div>
                </div>
              );
            })}
          </div>

          {step === 1 && (
            <div className="fs-detail-specs" style={{ boxShadow: "var(--fs-shadow-md)" }}>
              <h3 style={{ fontSize: 18, marginBottom: 24 }}>Step 1: Aircraft Details</h3>

              {errors.length > 0 && (
                <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 'var(--fs-radius-sm)', padding: '12px 16px', marginBottom: '20px' }}>
                  <p style={{ fontSize: 13, color: '#dc2626', fontWeight: 600, marginBottom: 8 }}>Please fix the following:</p>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13, color: '#dc2626' }}>
                    {errors.map((err, i) => <li key={i}>{err}</li>)}
                  </ul>
                </div>
              )}

              {/* CASA Rego Lookup - SLIMLINE */}
              <div style={{ marginBottom: 24 }}>
                <label className="fs-form-label" htmlFor="sell-rego-lookup">Aircraft Registration</label>
                <p style={{ fontSize: 12, color: 'var(--fs-ink-3)', margin: '4px 0 8px' }}>
                  Enter VH-DMK or just DMK. Check suggested details against your records.
                  {' '}Adapted from the <a href="https://www.casa.gov.au/aircraft/aircraft-registration/data-files-registered-aircraft" target="_blank" rel="noopener noreferrer">Civil Aviation Safety Authority</a> under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>.
                </p>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input
                    id="sell-rego-lookup"
                    disabled={isLookingUp}
                    className="fs-form-input"
                    placeholder="VH-ABC"
                    value={formData.rego}
                    onChange={e => handleInputChange('rego', e.target.value.toUpperCase())}
                    onKeyDown={handleRegoKey}
                    style={{
                      textTransform: 'uppercase',
                      fontWeight: 600,
                      letterSpacing: '0.05em',
                      flex: 1, minWidth: 0
                    }}
                    maxLength={8}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    onClick={lookupCASA}
                    disabled={isLookingUp || !australianRegistration(formData.rego)}
                    className="fs-rego-lookup-btn"
                  >
                    {isLookingUp ? 'Looking up…' : 'Look up rego'}
                  </button>
                </div>

                {lookupError && <p role="status" style={{fontSize:13,marginTop:8}}>{lookupError}</p>}
                {registerDate && (
                  <p role="status" style={{fontSize:13,marginTop:8}}>
                    CASA register dated {new Date(registerDate+'T00:00:00Z').toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})}. Check the suggestions below.
                  </p>
                )}

                {!showManualForm && !lookupError && !isLookingUp && (
                  <p style={{ fontSize: 12, color: 'var(--fs-ink-3)', marginTop: 8 }}>
                    Or <button
                      type="button"
                      onClick={() => setShowManualForm(true)}
                      style={{
                        textDecoration: 'underline',
                        textUnderlineOffset: 2,
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        color: 'var(--fs-ink)',
                        font: 'inherit',
                      }}
                    >skip and enter manually</button>
                  </p>
                )}
              </div>

              {/* Aircraft Details Form - Shows after lookup or manual entry */}
              {showManualForm && (
                <>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    marginBottom: 20,
                    paddingBottom: 16,
                    borderBottom: '1px solid var(--fs-gray-200)'
                  }}>
                    <h4 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Aircraft Details</h4>
                  </div>

                  <div className="fs-grid-2">
                    {useCataloguePicker ? (
                      // Catalogue picker — typeahead Make then typeahead Model.
                      // Picking a model auto-fills category, MTOW, seats,
                      // engine, etc. so the user only edits the year + condition.
                      <div className="fs-form-group" style={{ gridColumn: '1 / -1' }}>
                        <MakeModelPicker
                          initialMake={formData.manufacturer}
                          initialModel={formData.model}
                          onPick={({ make, model }) => {
                            suggestions.current = {};
                            setRegisterDate('');
                            const cat = getSeedCatalogue();
                            const fields = modelToFormFields(model, cat.makesBySlug);
                            setFormData(prev => ({
                              ...prev,
                              manufacturer: make?.name ?? prev.manufacturer,
                              model: fields.model ?? prev.model,
                              category: fields.category ?? prev.category,
                              seats: fields.seats ?? prev.seats,
                              mtow: fields.mtow ?? prev.mtow,
                              engineType: fields.engineType ?? prev.engineType,
                              model_slug: fields.model_slug,
                            }));
                          }}
                          onManualFallback={() => setUseCataloguePicker(false)}
                        />
                      </div>
                    ) : (
                      <>
                        <div className="fs-form-group">
                          <label className="fs-form-label" htmlFor="sell-manufacturer">Manufacturer *</label>
                          {customMake ? <input id="sell-manufacturer" className="fs-form-input" maxLength={80}
                            value={formData.manufacturer} placeholder="Enter manufacturer"
                            onChange={e=>handleInputChange('manufacturer',e.target.value)} /> :
                          <select id="sell-manufacturer"
                            className="fs-form-select"
                            value={formData.manufacturer}
                            onChange={e => {
                              if (e.target.value==='__manual__') {
                                setCustomMake(true);
                                handleInputChange('manufacturer','');
                              } else handleInputChange('manufacturer', e.target.value);
                            }}
                          >
                            <option value="">Select...</option>
                            {formData.manufacturer && !MANUFACTURERS.includes(formData.manufacturer) && (
                              <option value={formData.manufacturer}>{formData.manufacturer}</option>
                            )}
                            {MANUFACTURERS.map(m => <option key={m} value={m}>{m}</option>)}
                            <option value="__manual__">Other manufacturer…</option>
                          </select>}
                          <button
                            type="button"
                            onClick={() => setUseCataloguePicker(true)}
                            style={{ marginTop: 6, fontSize: 12, color: 'var(--fs-ink-3)', background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}
                          >
                            ← Back to catalogue search
                          </button>
                        </div>
                        <div className="fs-form-group">
                          <label className="fs-form-label" htmlFor="sell-model">Model *</label>
                          <input id="sell-model"
                            className="fs-form-input"
                            placeholder="e.g. SR22T, C182T"
                            value={formData.model}
                            onChange={e => handleInputChange('model', e.target.value)}
                          />
                        </div>
                      </>
                    )}
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-year">Year *</label>
                  <input id="sell-year"
                    className="fs-form-input"
                    type="number"
                    placeholder="2020"
                    value={formData.year}
                    onChange={e => handleInputChange('year', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-category">Category *</label>
                  <select id="sell-category"
                    className="fs-form-select"
                    value={formData.category}
                    onChange={e => handleInputChange('category', e.target.value)}
                  >
                    <option value="">Select...</option>
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-rego">Registration *</label>
                  <input id="sell-rego"
                    className="fs-form-input"
                    placeholder="VH-XXX"
                    value={formData.rego}
                    onChange={e => handleInputChange('rego', e.target.value.toUpperCase())}
                    style={{ textTransform: 'uppercase' }}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-condition">Condition *</label>
                  <select id="sell-condition"
                    className="fs-form-select"
                    value={formData.condition}
                    onChange={e => handleInputChange('condition', e.target.value)}
                  >
                    {CONDITIONS.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-price">Asking Price (AUD) *</label>
                  <input id="sell-price"
                    className="fs-form-input"
                    type="number"
                    placeholder="350000"
                    value={formData.price}
                    onChange={e => handleInputChange('price', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-state">Location (State) *</label>
                  <select id="sell-state"
                    className="fs-form-select"
                    value={formData.state}
                    onChange={e => handleInputChange('state', e.target.value)}
                  >
                    <option value="">Select...</option>
                    {STATES.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              </>
            )}
              {showManualForm && <button className="fs-form-submit" disabled={isLookingUp} onClick={() => handleContinue(2, validateStep1)} style={{ marginTop: 16 }}>Continue to Specs</button>}
            </div>
          )}

          {step === 2 && (
            <div className="fs-detail-specs" style={{ boxShadow: "var(--fs-shadow-md)" }}>
              <h3 ref={stepHeadingRef} tabIndex={-1} style={{ fontSize: 18 }}>Step 2: Specifications & Hours</h3>

              {errors.length > 0 && (
                <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 'var(--fs-radius-sm)', padding: '12px 16px', marginBottom: '20px' }}>
                  <p style={{ fontSize: 13, color: '#dc2626', fontWeight: 600, marginBottom: 8 }}>Please fix the following:</p>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13, color: '#dc2626' }}>
                    {errors.map((err, i) => <li key={i}>{err}</li>)}
                  </ul>
                </div>
              )}
              <div className="fs-grid-2" style={{ gap: 16 }}>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-ttaf">Total Time Airframe *</label>
                  <input id="sell-ttaf"
                    className="fs-form-input"
                    type="number"
                    min="0" step="any" placeholder="Hours"
                    value={formData.ttaf}
                    onChange={e => handleInputChange('ttaf', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-eng_hours">Engine Hours (SMOH) *</label>
                  <input id="sell-eng_hours"
                    className="fs-form-input"
                    type="number"
                    min="0" step="any" placeholder="Hours"
                    value={formData.eng_hours}
                    onChange={e => handleInputChange('eng_hours', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-mtow">Maximum take-off weight (kg)</label>
                  <input id="sell-mtow" type="number" min="1" max="999999" step="1" inputMode="numeric"
                    className="fs-form-input" value={formData.mtow} onChange={e=>handleInputChange('mtow',e.target.value)} />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-seats">Seating capacity</label>
                  <input id="sell-seats" type="number" min="1" max="1000" step="1" inputMode="numeric"
                    className="fs-form-input" value={formData.seats} onChange={e=>handleInputChange('seats',e.target.value)} />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-engineType">Engine Type</label>
                  <input id="sell-engineType"
                    className="fs-form-input"
                    placeholder="e.g. Lycoming IO-540"
                    value={formData.engineType}
                    onChange={e => handleInputChange('engineType', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="sell-propeller">Propeller</label>
                  <input id="sell-propeller"
                    className="fs-form-input"
                    placeholder="e.g. Hartzell 3-blade"
                    value={formData.propeller}
                    onChange={e => handleInputChange('propeller', e.target.value)}
                  />
                </div>
                <div className="fs-form-group" style={{ gridColumn: "1 / -1" }}>
                  <label className="fs-form-label" htmlFor="sell-avionics">Avionics</label>
                  <input id="sell-avionics"
                    className="fs-form-input"
                    placeholder="e.g. Garmin G1000 NXi, GFC700 autopilot"
                    value={formData.avionics || ''}
                    onChange={e => handleInputChange('avionics', e.target.value)}
                  />
                </div>
                <div className="fs-form-group" style={{ gridColumn: "1 / -1" }}>
                  <label className="fs-form-label" htmlFor="sell-description">Description *</label>
                  <textarea id="sell-description"
                    className="fs-form-textarea"
                    placeholder="Describe the aircraft condition, history, notable features..."
                    style={{ minHeight: 120 }}
                    value={formData.description || ''}
                    onChange={e => handleInputChange('description', e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
                <button className="fs-detail-cta fs-detail-cta-secondary" onClick={() => setStep(1)} style={{ flex: 1 }}>Back</button>
                <button className="fs-form-submit" onClick={() => handleContinue(3, validateStep2)} style={{ flex: 2, marginTop: 0 }}>Continue to Photos</button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="fs-detail-specs" style={{ boxShadow: "var(--fs-shadow-md)" }}>
              {!user ? (
                /* LOGIN PROMPT */
                <div style={{ textAlign: 'center', padding: '32px 24px' }}>
                  <div style={{
                    width: 64,
                    height: 64,
                    borderRadius: '50%',
                    background: '#eff6ff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 20px',
                    fontSize: 28
                  }}>
                    {Icons.user}
                  </div>
                  <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Sign in to continue</h3>
                  <p style={{ fontSize: 14, color: 'var(--fs-gray-500)', marginBottom: 24, maxWidth: 360, margin: '0 auto 24px' }}>
                    Create an account or sign in to submit your aircraft listing and manage your ads.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 280, margin: '0 auto' }}>
                    <button
                      className="fs-form-submit"
                      onClick={() => setPage && setPage('login')}
                      style={{ marginTop: 0 }}
                    >
                      Sign In / Create Account
                    </button>
                    <button
                      className="fs-detail-cta fs-detail-cta-secondary"
                      onClick={() => setStep(2)}
                    >
                      Back to Edit
                    </button>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--fs-ink-3)', marginTop: 20 }}>
                    Free to list. No credit card required.
                  </p>
                </div>
              ) : (
                /* LOGGED IN - SHOW SUBMIT FORM */
                <>
                  <h3 ref={stepHeadingRef} tabIndex={-1} style={{ fontSize: 18 }}>Step 3: Photos & Submit</h3>
                  {submitSuccess ? (
                    <div style={{ textAlign: "center", padding: "40px 24px" }}>
                      <div style={{ width: 64, height: 64, borderRadius: "50%", background: "#d1fae5", color: "#059669", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", fontSize: 28 }}>{Icons.check}</div>
                      <h3 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>Listing Submitted!</h3>
                      <p style={{ fontSize: 14, color: "var(--fs-gray-500)", marginBottom: 24 }}>Your listing has been submitted for review. You can follow its status and manage the details from your dashboard.</p>
                      <button className="fs-form-submit" style={{ maxWidth: 220, margin: "0 auto" }} onClick={() => setPage('dashboard')}>Go to Dashboard</button>
                    </div>
                  ) : (
                    <>
                      {/* Accept HEIC in the file picker too — iPhones default to it.
                          processImages converts HEIC -> JPG in the browser before
                          upload, plus compresses every file to <= 1.5 MB and strips
                          EXIF. Without this step Vercel's 4.5 MB body limit + the
                          Supabase 5 MB-per-file cap would reject typical iPhone
                          shots. */}
                      <fieldset disabled={submitting} style={{border:0,padding:0,margin:0,minWidth:0}}>
                      <input ref={fileInputRef} type="file" accept="image/*,.heic,.heif" multiple style={{ display: "none" }} onChange={async (e) => {
                        const files = Array.from(e.target.files);
                        if (!files.length) return;
                        setUploadingImages(true);
                        try {
                          setPhotoError('');
                          const prepared = await processImages(files);
                          const urls = prepared.map(preparePreview);
                          setUploadedImages(prev => [...prev, ...urls]);
                        } catch (err) {
                          setPhotoError(err.message || 'Could not prepare photos. Please choose them again.');
                        } finally {
                          setUploadingImages(false);
                          // Reset the input so re-selecting the same file fires onChange again.
                          if (e.target) e.target.value = '';
                        }
                      }} />
                      <div style={{ border: "2px dashed var(--fs-gray-200)", borderRadius: "var(--fs-radius)", padding: 32, textAlign: "center", marginBottom: 20 }}>
                        <div style={{ color: "var(--fs-ink-3)", marginBottom: 8 }}>{Icons.camera}</div>
                        <p style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>Upload Photos</p>
                        <p style={{ fontSize: 12, color: "var(--fs-ink-3)" }}>Minimum 4 photos recommended. Include exterior, cockpit, panel, and engine bay.</p>
                        {uploadedImages.length > 0 && (
                          <div style={{ margin: "12px 0" }}>
                            <PhotoReorder
                              urls={uploadedImages}
                              onChange={setUploadedImages}
                              onRemove={(url) => { discardPreview(url); setUploadedImages(prev => prev.filter(u => u !== url)); }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
                              <p style={{ fontSize: 11, color: 'var(--fs-ink-3)', margin: 0 }}>
                                First photo is your hero — drag to reorder.
                              </p>
                              <button
                                type="button"
                                className="fs-detail-cta fs-detail-cta-secondary"
                                style={{ padding: '6px 12px', fontSize: 12, margin: 0 }}
                                onClick={() => setCrop({ url: uploadedImages[0], file: files.current.get(uploadedImages[0])?.file })}
                                disabled={!uploadedImages[0] || uploadingImages || submitting}
                              >
                                Crop hero
                              </button>
                            </div>
                          </div>
                        )}
                        <button className="fs-detail-cta fs-detail-cta-secondary" style={{ maxWidth: 200, margin: "16px auto 0" }} onClick={() => fileInputRef.current?.click()} disabled={uploadingImages || submitting}>
                          {uploadingImages ? "Preparing photos…" : `Choose Files${uploadedImages.length > 0 ? ` (${uploadedImages.length} added)` : ''}`}
                        </button>
                      </div>
                      {/* Listing fee summary. Computed from category + price + rego —
                          experimental / LSA / ultralight / RAAus-registered list free,
                          certified <$500k flat $99, certified ≥$500k $99 + 0.025% of
                          the amount above $500k. Stripe checkout will plug in at the
                          submit handler once payments are wired; until then the fee
                          is shown for transparency and the submit goes straight
                          through. */}
                      {(() => {
                        const fee = calculateListingFee({
                          category: formData.category,
                          price: Number(formData.price) || 0,
                          rego: formData.rego,
                        });
                        return (
                          <div style={{
                            margin: '0 0 16px',
                            padding: '14px 18px',
                            background: fee.free ? '#f3faf5' : '#f8fafc',
                            border: `1px solid ${fee.free ? '#b6dfc1' : 'var(--fs-line)'}`,
                            borderRadius: 'var(--fs-radius)',
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fs-ink)' }}>
                                Listing fee
                              </span>
                              <span style={{
                                fontSize: 18, fontWeight: 700,
                                color: fee.free ? '#1a7f37' : 'var(--fs-ink)',
                                fontVariantNumeric: 'tabular-nums',
                              }}>
                                {fmtAud(fee.feeAud)}
                              </span>
                            </div>
                            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fs-ink-3)' }}>
                              {fee.reason}
                            </p>
                            {fee.breakdown.length > 1 && (
                              <ul style={{ margin: '8px 0 0', padding: 0, listStyle: 'none' }}>
                                {fee.breakdown.map((b, i) => (
                                  <li key={i} style={{
                                    display: 'flex', justifyContent: 'space-between',
                                    fontSize: 12, color: 'var(--fs-ink-3)', padding: '2px 0',
                                  }}>
                                    <span>{b.label}</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtAud(b.amount)}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })()}
                      </fieldset>
                      {photoError && <div role="alert">{photoError} <button type="button" onClick={() => setPhotoError('')}>Discard failed selection</button></div>}
                      {progress && <p role="status">{progress}</p>}
                      {submitError && (
                        <div role="alert" style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "var(--fs-radius-sm)", marginBottom: 12, fontSize: 13, color: "#dc2626" }}>{submitError}</div>
                      )}
                      <div style={{ display: "flex", gap: 12 }}>
                        <button className="fs-detail-cta fs-detail-cta-secondary" disabled={submitting || uploadingImages} onClick={() => setStep(2)} style={{ flex: 1 }}>Back</button>
                        <button
                          className="fs-form-submit"
                          style={{ flex: 2, marginTop: 0, opacity: submitting ? 0.7 : 1, cursor: submitting ? "not-allowed" : "pointer" }}
                          disabled={submitting || uploadingImages || !!photoError}
                          onClick={async () => {
                            // P0 — block listing creation until the user
                            // has confirmed their email. Stops spam +
                            // unverified-account scams.
                            if (!isVerified(user)) {
                              setSubmitError('Please verify your email before listing. Check your inbox for the confirmation link.');
                              return;
                            }
                            setSubmitting(true);
                            setSubmitError(null);
                            try {
                              await submitAircraft({
                                title: `${formData.year} ${formData.manufacturer} ${formData.model}`.trim(),
                                manufacturer: formData.manufacturer,
                                model: formData.model,
                                model_slug: formData.model_slug || null,
                                year: parseInt(formData.year),
                                category: formData.category,
                                rego: formData.rego,
                                condition: formData.condition,
                                price: parseInt(formData.price),
                                state: formData.state,
                                city: formData.city || formData.state,
                                ttaf: Number(formData.ttaf),
                                eng_hours: Number(formData.eng_hours),
                                avionics: formData.avionics,
                                description: formData.description,
                                engine_type: formData.engineType || null,
                                mtow: Number(formData.mtow) || null,
                                specs: { engine: formData.engineType, propeller: formData.propeller,
                                  seats: Number(formData.seats) || null, mtow_kg: Number(formData.mtow) || null,
                                  catalogue_slug: formData.model_slug || null },
                              }, user.id, uploadedImages.map(url => files.current.get(url)), submission.current, setProgress);
                              track('listing_submitted', { photos: uploadedImages.length > 0 });
                              setSubmitSuccess(true);
                            } catch (err) {
                              track('listing_submit_failed', { stage: submission.current.created ? 'photos' : 'details' });
                              setSubmitError(submission.current.created
                                ? 'Your listing is saved. Retry to finish the photos, or complete it in your dashboard.'
                                : err.code === '23505' ? 'This registration already has a listing. Check your dashboard.'
                                : 'Could not save your listing. Check your details and try again.');
                            } finally {
                              setProgress('');
                              setSubmitting(false);
                            }
                          }}
                        >
                          {submitting ? "Submitting..." : "Submit Listing for Review"}
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          </EmailVerifyGate>
        </div>
      </section>
      {croppingUrl && (
        <HeroCropper
          srcUrl={croppingUrl}
          sourceFile={crop.file}
          onClose={() => setCrop(null)}
          onSave={async (croppedFile) => {
            const url = preparePreview(croppedFile);
            discardPreview(croppingUrl);
            setUploadedImages(prev => [url, ...prev.slice(1)]);
            setCrop(null);
          }}
        />
      )}
    </>
  );
};

export default SellPage;

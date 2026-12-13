'use client';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export default function AdminTwoFactorPrompt({children, signOut}) {
  const [phase,setPhase] = useState('checking');
  const [factor,setFactor] = useState(null);
  const [code,setCode] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const mfa = supabase.auth.mfa;

  useEffect(() => {
    if (phase !== 'checking') return;
    let current = true;
    async function check() {
      const level = await mfa.getAuthenticatorAssuranceLevel();
      if (!current) return;
      if (level.error) throw level.error;
      if (level.data.currentLevel === 'aal2') return setPhase('ready');
      const factors = await mfa.listFactors();
      if (!current) return;
      if (factors.error) throw factors.error;
      const totp = factors.data.totp[0];
      setFactor(totp);
      setPhase(totp ? 'verify' : 'enrol');
    }
    check().catch(() => { if (current) setPhase('retry'); });
    return () => { current = false; };
  }, [mfa,phase]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (phase === 'retry') return setPhase('checking');
      if (phase === 'enrol') {
        const result = await mfa.enroll({factorType:'totp', issuer:'FlightSales'});
        if (result.error) throw result.error;
        setFactor(result.data);
        setPhase('verify');
        return;
      }
      const result = await mfa.challengeAndVerify({factorId:factor.id,code});
      if (result.error) throw result.error;
      setFactor(null);
      setPhase('checking');
    } catch {
      setError(phase === 'verify' ? 'Verification failed. Try a fresh six-digit code.' : 'Setup unavailable. Please try again.');
    } finally { setCode(''); setBusy(false); }
  }

  if (phase === 'ready') return children;
  return <form onSubmit={submit} className="fs-container" style={{maxWidth:480,padding:'48px 20px'}}>
    <h1>Admin verification</h1>
    {phase==='checking' && <p role="status">Checking sign-in…</p>}
    {phase==='retry' && <p role="alert">Could not check your sign-in.</p>}
    {phase==='enrol' && <p>Set up an authenticator app to access FlightSales operations.</p>}
    {phase==='verify' && <>
      {factor.totp?.qr_code && <p>Scan this in your authenticator app.<br/><img width="200" height="200" src={factor.totp.qr_code} alt="Authenticator setup QR code" /></p>}
      <label>Authenticator code<input className="fs-form-input" required pattern="[0-9]{6}" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={e=>setCode(e.target.value)} /></label>
    </>}
    {error && <p role="alert">{error}</p>}
    {phase!=='checking' && <button className="fs-btn-primary" disabled={busy}>{phase==='verify'?'Verify':phase==='retry'?'Retry':'Set up authenticator'}</button>}
    <button type="button" className="fs-btn-outline" onClick={signOut}>Sign out</button>
  </form>;
}

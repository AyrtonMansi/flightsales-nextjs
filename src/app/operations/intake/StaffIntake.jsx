'use client';
import {useState} from 'react';
import {useApp} from '@/components/AppProvider';
import AdminTwoFactorPrompt from '@/components/admin/AdminTwoFactorPrompt';
import IntakeTab from '@/components/admin/tabs/IntakeTab';

export default function StaffIntake() {
  const {sessionReady,effectiveUser,signIn,signOut}=useApp();
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  async function login(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {await signIn(form.get('email').trim(),form.get('password'));}
    catch {setFailed(true);}
    finally {setBusy(false);}
  }
  return <main style={{maxWidth:920,margin:'auto',padding:'42px 5%'}}>
    <header style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:12,marginBottom:24}}>
      <h1 style={{fontSize:'clamp(21px,4vw,30px)',lineHeight:1.2}}>FlightSales operations</h1>
      {sessionReady&&effectiveUser&&<button className="fs-btn fs-btn-secondary" style={{minHeight:44}} onClick={signOut}>Sign out</button>}
    </header>
    {!sessionReady?<p>Checking access…</p>:!effectiveUser?<form method="post" onSubmit={login} style={{maxWidth:440,display:'grid',gap:16}}>
      <p>Staff sign-in</p>
      <label>Email<input className="fs-form-input" name="email" type="email" autoComplete="username" required/></label>
      <label>Password<input className="fs-form-input" name="password" type="password" autoComplete="current-password" required/></label>
      {failed&&<p role="alert">Sign-in unavailable. Check your details and retry.</p>}
      <button className="fs-btn fs-btn-primary" disabled={busy}>Sign in</button>
    </form>:<>
      {effectiveUser.role==='admin'?<AdminTwoFactorPrompt signOut={signOut}><IntakeTab/></AdminTwoFactorPrompt>:<p>Staff access required.</p>}
    </>}
  </main>;
}

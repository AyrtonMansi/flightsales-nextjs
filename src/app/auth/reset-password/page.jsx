'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { beginRecovery } from '../../../lib/passwordRecovery';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const pending = useRef(null);
  const [recovery, setRecovery] = useState(null);
  const [issue, setIssue] = useState('');
  const sessionReady = !!recovery && !issue;

  useEffect(() => {
    let active = true;
    // Strict Mode may remount the effect after the link has been cleared.
    pending.current ??= beginRecovery();
    const timer = setTimeout(() => {
      active = false;
      setIssue('expired');
    }, 10000);
    pending.current.catch(() => null).then(result => {
      if (!active) return;
      clearTimeout(timer);
      if (!result) setIssue('expired');
      else if (result.conflict) setIssue('conflict');
      else setRecovery(result);
    });
    return () => { active = false; clearTimeout(timer); };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!sessionReady || loading) return;
    setError(null);
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setLoading(true);
    try {
      const result = await recovery.change(password);
      if (result === 'conflict' || result === 'expired') {
        setIssue(result);
      } else if (result === 'same') {
        setError('Choose a different password from your previous one.');
        return;
      } else if (result !== 'updated') {
        setError('We couldn’t update your password. Check the password requirements and try again.');
        return;
      } else {
        setDone(true);
      }
      setPassword('');
      setConfirm('');
      setRecovery(null);
      pending.current = null;
    } catch {
      setError('We couldn’t confirm the change. Check your connection and try signing in before retrying.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="fs-reset-page" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: '#FFFFFF', fontFamily: "'Inter', system-ui, sans-serif" }}>
      <div style={{ width: '100%', maxWidth: 440, padding: 32, border: '1px solid #EEEEEE', borderRadius: 12 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.04em', marginBottom: 8, color: '#000' }}>Set a new password</h1>
        <p style={{ fontSize: 14, color: '#545454', marginBottom: 24, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          {sessionReady && <>For <strong>{recovery.email}</strong>. Choose a password with at least 8 characters.</>}
        </p>

        {!sessionReady && !done && !issue && (
          <div style={{ padding: 16, background: '#F6F6F6', borderRadius: 8, fontSize: 14, color: '#545454', marginBottom: 16 }}>
            <span role="status">Verifying reset link…</span>
          </div>
        )}

        {!sessionReady && !done && issue && (
          <div role="alert" style={{ padding: 16, background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8, fontSize: 14, color: '#9A3412', marginBottom: 16, lineHeight: 1.5 }}>
            <div style={{ fontWeight: 600, marginBottom: 4, color: '#7C2D12' }}>This reset link didn&apos;t work</div>
            <p style={{ margin: '0 0 12px' }}>
              {issue === 'conflict'
                ? 'A different FlightSales account is signed in. Sign out of that account, then request a fresh link for your listing email.'
                : 'The link may have expired or already been used. Request a fresh link and try again.'}
            </p>
            {issue === 'conflict' && <p><a href="/dashboard">Return to the signed-in account</a></p>}
            <button
              type="button"
              onClick={() => router.push('/login?reset=1')}
              style={{
                padding: '10px 18px',
                background: '#000',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              Request a new reset link →
            </button>
          </div>
        )}

        {done ? (
          <div role="status" style={{ padding: 24, background: '#F6F6F6', borderRadius: 8, textAlign: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#000', marginBottom: 4 }}>Password updated</div>
            <p style={{ fontSize: 14, color: '#545454' }}><a href="/login?next=%2Fdashboard">Sign in to your dashboard</a></p>
          </div>
        ) : sessionReady && (
          <form onSubmit={handleSubmit}>
            {error && <p role="alert" style={{ fontSize: 13, color: '#E11900', marginBottom: 12 }}>{error}</p>}
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="reset-password" style={{ display: 'block', fontSize: 14, fontWeight: 600, marginBottom: 6 }}>New password</label>
              <input
                type="password"
                id="reset-password" autoComplete="new-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                minLength={8}
                style={{ width: '100%', padding: 12, border: '1px solid #EEEEEE', borderRadius: 8, fontSize: 14.5, fontFamily: 'inherit', outline: 'none' }}
                onFocus={e => e.target.style.borderColor = '#000'}
                onBlur={e => e.target.style.borderColor = '#EEEEEE'}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label htmlFor="reset-confirm" style={{ display: 'block', fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Confirm password</label>
              <input
                type="password"
                id="reset-confirm" autoComplete="new-password"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                required
                minLength={8}
                style={{ width: '100%', padding: 12, border: '1px solid #EEEEEE', borderRadius: 8, fontSize: 14.5, fontFamily: 'inherit', outline: 'none' }}
                onFocus={e => e.target.style.borderColor = '#000'}
                onBlur={e => e.target.style.borderColor = '#EEEEEE'}
              />
            </div>
            <button
              type="submit"
              disabled={loading || !sessionReady}
              style={{ width: '100%', padding: 14, background: '#000', color: 'white', border: 'none', borderRadius: 8, fontSize: 15, fontWeight: 600, cursor: loading || !sessionReady ? 'not-allowed' : 'pointer', opacity: loading || !sessionReady ? 0.5 : 1, fontFamily: 'inherit' }}
            >
              {loading ? 'Updating...' : 'Update password'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

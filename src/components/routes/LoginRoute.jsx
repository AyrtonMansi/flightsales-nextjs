'use client';
import { useApp } from '../AppProvider';
import LoginPage from '../pages/LoginPage';

export default function LoginRoute() {
  const { navigate, signIn, signUp, signInWithGoogle, resetPassword, loginDemo } = useApp();
  return (
    <LoginPage
      setPage={navigate}
      signIn={signIn}
      signUp={signUp}
      signInWithGoogle={signInWithGoogle}
      resetPassword={resetPassword}
      loginDemo={loginDemo}
    />
  );
}

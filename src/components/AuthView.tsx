import React, { useState } from 'react';
import { ArrowRight, KeyRound, Mail, User, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { EmberLogo } from './EmberLogo.tsx';
import { api, setMemoryToken, ApiError } from '../lib/api.ts';
import type { AuthUser } from '../types/ember.ts';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser, token: string) => void;
}

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password });
        setMemoryToken(res.token);
        onAuthenticated(res.user, res.token);
      } else if (mode === 'register') {
        const res = await api.register({ email, username, displayName, password });
        setMemoryToken(res.token);
        onAuthenticated(res.user, res.token);
      } else if (mode === 'forgot') {
        const res = await api.forgotPassword(email);
        setNotice(res.message);
        if (res.recoveryCode) {
          setIssuedCode(res.recoveryCode);
          setRecoveryCode(res.recoveryCode);
        }
        setMode('reset');
      } else if (mode === 'reset') {
        const res = await api.resetPassword({ email, code: recoveryCode, newPassword });
        setMemoryToken(res.token);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full w-full flex bg-[var(--bg-rail)] overflow-y-auto">
      {/* Left Architectural Brand Panel (Desktop) */}
      <div className="hidden lg:flex relative lg:w-[46%] xl:w-[48%] min-h-full overflow-hidden border-r border-[var(--border-subtle)]">
        <img
          src="/src/assets/images/ember_auth_panel_1797987319277.jpg"
          alt="EMBER volcanic basalt and crimson edge architecture"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/35" />
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <EmberLogo size={30} showWordmark />
          <div className="max-w-md space-y-4">
            <h1 className="font-display text-4xl xl:text-[42px] font-semibold leading-[1.12] tracking-tight text-white [text-wrap:balance]">
              Conversations built for permanence.
            </h1>
            <p className="text-[15px] leading-relaxed text-zinc-300">
              Create private communities, organize structured channels, manage granular roles, and talk in real time without the clutter.
            </p>
            <div className="pt-2 flex items-center gap-3 text-xs text-zinc-400">
              <span>Real-time channels</span>
              <span aria-hidden="true">·</span>
              <span>Role permissions</span>
              <span aria-hidden="true">·</span>
              <span>Private direct messages</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="flex-1 flex flex-col justify-center items-center px-6 py-10 sm:px-10 bg-[var(--bg-canvas)]">
        <div className="w-full max-w-[400px] ember-fade-in">
          <div className="lg:hidden mb-8 flex justify-center">
            <EmberLogo size={30} showWordmark />
          </div>

          <div className="mb-7">
            <h2 className="font-display text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
              {mode === 'login' && 'Sign in to EMBER'}
              {mode === 'register' && 'Create your account'}
              {mode === 'forgot' && 'Recover your account'}
              {mode === 'reset' && 'Set a new password'}
            </h2>
            <p className="text-sm text-[var(--text-muted)] mt-1.5">
              {mode === 'login' && 'Enter your email and password to continue.'}
              {mode === 'register' && 'Choose a unique handle to join or create communities.'}
              {mode === 'forgot' && 'Enter your account email to generate a recovery code.'}
              {mode === 'reset' && 'Confirm the 6-digit recovery code and choose a new password.'}
            </p>
          </div>

          {/* Mode Tabs */}
          {(mode === 'login' || mode === 'register') && (
            <div className="grid grid-cols-2 p-1 mb-6 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('login');
                }}
                className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('register');
                }}
                className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-900/60 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mb-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-secondary)]">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <div>
                <p>{notice}</p>
                {issuedCode && (
                  <p className="mt-1 font-mono text-[var(--ember-accent-text)]">
                    Recovery code: {issuedCode}
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5" htmlFor="auth-email">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)] transition-colors"
                />
              </div>
            </div>

            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5" htmlFor="auth-username">
                    Unique username
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-username"
                      type="text"
                      required
                      minLength={3}
                      maxLength={24}
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
                      placeholder="your_handle"
                      className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)] transition-colors font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5" htmlFor="auth-display">
                    Display name
                  </label>
                  <input
                    id="auth-display"
                    type="text"
                    required
                    maxLength={40}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="How others see you"
                    className="w-full h-11 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)] transition-colors"
                  />
                </div>
              </>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="auth-password">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setMode('forgot');
                      }}
                      className="text-xs text-[var(--ember-accent-text)] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter password'}
                    className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)] transition-colors"
                  />
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5" htmlFor="auth-code">
                    6-digit recovery code
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-code"
                      type="text"
                      required
                      maxLength={6}
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="000000"
                      className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] font-mono tracking-widest focus:border-[var(--ember-accent)] transition-colors"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5" htmlFor="auth-new-password">
                    New password
                  </label>
                  <input
                    id="auth-new-password"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full h-11 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)] transition-colors"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 mt-2 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <span>
                {busy
                  ? 'Please wait…'
                  : mode === 'login'
                    ? 'Sign in'
                    : mode === 'register'
                      ? 'Create account'
                      : mode === 'forgot'
                        ? 'Generate recovery code'
                        : 'Update password'}
              </span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {(mode === 'forgot' || mode === 'reset') && (
            <button
              type="button"
              onClick={() => {
                resetMessages();
                setIssuedCode(null);
                setMode('login');
              }}
              className="w-full mt-4 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

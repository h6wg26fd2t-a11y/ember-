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
        setRecoveryCode('');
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

  const inputClass =
    'w-full h-11 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus:border-[var(--ember-accent)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors';

  return (
    <div className="h-full w-full flex bg-[var(--bg-rail)] overflow-y-auto pt-safe pb-safe">
      {/* Architectural Brand Panel (Desktop) */}
      <div className="hidden lg:flex relative lg:w-[46%] xl:w-[48%] min-h-full overflow-hidden border-r border-[var(--border-subtle)] bg-[#070709]">
        <img
          src="/src/assets/images/ember_auth_panel_1797987319277.jpg"
          alt="Obsidian basalt monolith with a fine crimson edge"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#070709]/95 via-[#070709]/40 to-[#070709]/35" />
        <div className="relative z-10 flex flex-col justify-between p-12 xl:p-14 w-full">
          <EmberLogo size={28} showWordmark inverted />

          <div className="max-w-[420px] space-y-5">
            <div className="w-10 h-px bg-[var(--ember-accent)]" aria-hidden="true" />
            <h1 className="font-display text-[36px] xl:text-[42px] font-semibold leading-[1.1] tracking-[-0.025em] text-[#F4F4F6] [text-wrap:balance]">
              Conversations built for permanence.
            </h1>
            <p className="text-[14.5px] leading-[1.65] text-zinc-300/90">
              Private communities, structured channels, granular role control, and direct voice rooms — crafted without clutter or noise.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
              <span>Channels &amp; DMs</span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>Voice rooms</span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>Role permissions</span>
            </div>
          </div>
        </div>
      </div>

      {/* Authentication Panel */}
      <div className="flex-1 flex flex-col justify-center items-center px-5 py-10 sm:px-10 bg-[var(--bg-canvas)] relative">
        {/* Mobile Brand Header */}
        <div className="w-full max-w-[408px] ember-fade-in">
          <div className="lg:hidden mb-9 flex flex-col items-center gap-2 text-center">
            <EmberLogo size={32} showWordmark />
            <p className="text-xs text-[var(--text-muted)]">Private communities, chat &amp; voice</p>
          </div>

          <div className="p-6 sm:p-8 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] ember-shadow-popover">
            <div className="mb-6">
              <h2 className="font-display text-[22px] font-semibold text-[var(--text-primary)] tracking-[-0.02em] leading-tight">
                {mode === 'login' && 'Sign in to EMBER'}
                {mode === 'register' && 'Create your account'}
                {mode === 'forgot' && 'Recover your account'}
                {mode === 'reset' && 'Set a new password'}
              </h2>
              <p className="text-[13px] text-[var(--text-muted)] mt-1.5 leading-relaxed">
                {mode === 'login' && 'Enter your credentials to access your communities.'}
                {mode === 'register' && 'Choose a unique handle to get started.'}
                {mode === 'forgot' && 'Enter your account email to request a recovery code.'}
                {mode === 'reset' && 'Enter the 6-digit code sent to your email and pick a new password.'}
              </p>
            </div>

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
              <div className="mb-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            {notice && (
              <div className="mb-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-strong)] text-xs text-[var(--text-secondary)]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                <p className="leading-relaxed">{notice}</p>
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
                    className={`${inputClass} pl-10 pr-3.5`}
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
                        className={`${inputClass} pl-10 pr-3.5 font-mono`}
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
                      className={`${inputClass} px-3.5`}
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
                      className={`${inputClass} pl-10 pr-3.5`}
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
                        className={`${inputClass} pl-10 pr-3.5 font-mono tracking-[0.25em]`}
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
                      className={`${inputClass} px-3.5`}
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 mt-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-60 text-white text-sm font-medium transition-colors"
              >
                <span>
                  {busy
                    ? 'Please wait…'
                    : mode === 'login'
                      ? 'Sign in'
                      : mode === 'register'
                        ? 'Create account'
                        : mode === 'forgot'
                          ? 'Send recovery code'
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
                  setRecoveryCode('');
                  setMode('login');
                }}
                className="w-full mt-5 pt-4 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                Back to sign in
              </button>
            )}
          </div>

          <p className="mt-6 text-center text-[11px] text-[var(--text-muted)]">
            EMBER — independent real-time communication
          </p>
        </div>
      </div>
    </div>
  );
};

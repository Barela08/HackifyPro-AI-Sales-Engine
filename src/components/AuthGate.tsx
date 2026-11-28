import React from 'react';
import { ShieldCheck, ArrowRight, LogOut, AlertCircle } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { UserProfile } from '../lib/types';

interface AuthGateProps {
  authLoading: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  authError: string | null;
  onSignInGoogle: () => void;
  onSignOut: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  authLoading,
  firebaseUser,
  profile,
  authError,
  onSignInGoogle,
  onSignOut,
}) => {
  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-700">Verifying HackifyPro workspace session...</p>
        </div>
      </div>
    );
  }

  if (firebaseUser && !firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-700">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-semibold text-slate-900">Email Verification Required</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Your account ({firebaseUser.email}) must have a verified email address to access HackifyPro AI Sales Engine.
          </p>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (firebaseUser && profile?.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-4">
          <div className="flex items-center gap-2.5 text-rose-700">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-semibold text-slate-900">Account Suspended</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Access for {profile.email} is currently suspended by a HackifyPro administrator.
          </p>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-6 md:p-12">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none" className="shrink-0" aria-hidden="true">
            <rect width="28" height="28" rx="6" fill="#4F46E5" />
            <path d="M8 9h4v4H8V9zm8 0h4v10h-4V9zM8 15h4v4H8v-4z" fill="#FFFFFF" />
          </svg>
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
            HackifyPro AI Sales Engine
          </span>
        </div>
        <span className="hidden sm:inline text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
          Product of HackifyPro
        </span>
      </header>

      <main className="max-w-5xl w-full mx-auto my-auto py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-sm font-medium text-indigo-600">
            Sales Intelligence · Website Auditing · Ethical CRM
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight leading-tight text-balance">
            Discover Indian businesses, verify real digital gaps, and build respectful sales conversations.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
            A product of HackifyPro. Powered by live business directory &amp; Tavily research, SSRF-hardened website auditing, explainable lead scoring, and an autonomous Official Meta WhatsApp Cloud API sales agent.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-slate-200">
            <div>
              <p className="text-sm font-semibold text-slate-900">Verified Evidence</p>
              <p className="text-xs text-slate-600 mt-1">
                Every score and audit cites observable facts—zero fabricated claims.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">WhatsApp Cloud API</p>
              <p className="text-xs text-slate-600 mt-1">
                Autonomous multilingual replies in 24 languages with human handoff.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Role-Enforced Security</p>
              <p className="text-xs text-slate-600 mt-1">
                Signed Meta webhooks, Firestore rules, consent controls, and audit trails.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-indigo-600">
                <ShieldCheck className="w-5 h-5" />
                <span className="text-xs font-semibold tracking-wide">Workspace Access</span>
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Sign in to HackifyPro
              </h2>
              <p className="text-sm text-slate-600">
                Authenticate with your verified Google account to access your CRM, research queue, and AI sales workspace.
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700" role="alert">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={onSignInGoogle}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 transition-colors cursor-pointer"
            >
              <span>Continue with Google</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <p className="text-xs text-slate-500 leading-relaxed">
              New accounts default to Sales Agent permissions. Role upgrades and AI provider controls are managed by the Master Admin.
            </p>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 border-t border-slate-200 pt-6">
        <span>HackifyPro AI Sales Engine · A product of HackifyPro</span>
        <span>Consent-First B2B Outreach · No Automated Unsolicited Messaging</span>
      </footer>
    </div>
  );
};

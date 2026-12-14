import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound, X } from 'lucide-react';
import { ROLE_CONFIGS } from '../../config/roles';
import type { UserRole } from '../../types/auth';

interface ForgotPasswordModalProps {
  isOpen: boolean;
  activeRole: UserRole;
  onClose: () => void;
}

export function ForgotPasswordModal({ isOpen, activeRole, onClose }: ForgotPasswordModalProps) {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setEmail('');
      setSubmitted(false);
      setError('');
      return;
    }

    const timer = setTimeout(() => inputRef.current?.focus(), 50);
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Please enter a valid corporate email address.');
      return;
    }
    setError('');
    setSubmitted(true);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forgot-password-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-card__header">
          <div className="modal-card__icon">
            <KeyRound size={18} strokeWidth={1.6} />
          </div>
          <button
            type="button"
            className="modal-card__close"
            onClick={onClose}
            aria-label="Close password recovery dialog"
          >
            <X size={18} strokeWidth={1.6} />
          </button>
        </div>

        <h3 id="forgot-password-title" className="modal-card__title">
          Credential Recovery
        </h3>
        <p className="modal-card__subtitle">
          Request a reset link for your{' '}
          <span className="text-strong">{ROLE_CONFIGS[activeRole].label}</span> account, or contact
          your workspace administrator.
        </p>

        {submitted ? (
          <div className="modal-card__success">
            <CheckCircle2 size={20} strokeWidth={1.6} />
            <div>
              <p className="modal-card__success-title">Recovery request logged</p>
              <p className="modal-card__success-body">
                If an enterprise account matches <span className="text-strong">{email}</span>,
                instructions will be dispatched by your identity provider.
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="modal-card__form" noValidate>
            <div className="form-field">
              <label htmlFor="recovery-email" className="form-label">
                Corporate Email
              </label>
              <input
                ref={inputRef}
                id="recovery-email"
                type="email"
                className={`form-input ${error ? 'is-invalid' : ''}`}
                placeholder="name@company.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError('');
                }}
                autoComplete="email"
              />
              {error && (
                <p className="field-error" role="alert">
                  {error}
                </p>
              )}
            </div>

            <div className="modal-card__actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Send Reset Request
              </button>
            </div>
          </form>
        )}

        {submitted && (
          <div className="modal-card__actions">
            <button type="button" className="btn-primary btn-full" onClick={onClose}>
              Return to Sign In
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

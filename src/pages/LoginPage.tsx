import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, ShieldCheck, User } from 'lucide-react';
import { ForgotPasswordModal } from '../components/auth/ForgotPasswordModal';
import { RightVisualPanel } from '../components/auth/RightVisualPanel';
import { RoleSelector } from '../components/auth/RoleSelector';
import { BRAND_NAME, ROLE_CONFIGS } from '../config/roles';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/auth';

interface RoleFormState {
  username: string;
  password: string;
}

interface FieldErrors {
  username?: string;
  password?: string;
}

export function LoginPage() {
  const { isAuthenticated, user, login } = useAuth();
  const navigate = useNavigate();

  const [activeRole, setActiveRole] = useState<UserRole>('analyst');
  const [formByRole, setFormByRole] = useState<Record<UserRole, RoleFormState>>({
    analyst: { username: '', password: '' },
    owner: { username: '', password: '' },
  });
  const [showPasswordByRole, setShowPasswordByRole] = useState<Record<UserRole, boolean>>({
    analyst: false,
    owner: false,
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [authError, setAuthError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isForgotOpen, setIsForgotOpen] = useState<boolean>(false);

  if (isAuthenticated && user) {
    return <Navigate to={ROLE_CONFIGS[user.role].redirectPath} replace />;
  }

  const currentConfig = ROLE_CONFIGS[activeRole];
  const currentForm = formByRole[activeRole];
  const showPassword = showPasswordByRole[activeRole];

  const handleRoleChange = (nextRole: UserRole) => {
    if (nextRole === activeRole || isSubmitting) return;
    setActiveRole(nextRole);
    setFieldErrors({});
    setAuthError('');
  };

  const updateField = (field: keyof RoleFormState, value: string) => {
    setFormByRole((prev) => ({
      ...prev,
      [activeRole]: {
        ...prev[activeRole],
        [field]: value,
      },
    }));

    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (authError) {
      setAuthError('');
    }
  };

  const togglePasswordVisibility = () => {
    setShowPasswordByRole((prev) => ({
      ...prev,
      [activeRole]: !prev[activeRole],
    }));
  };

  const validate = (): boolean => {
    const errors: FieldErrors = {};
    if (!currentForm.username.trim()) {
      errors.username = 'Username is required.';
    }
    if (!currentForm.password) {
      errors.password = 'Password is required.';
    } else if (currentForm.password.length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!validate()) return;

    setIsSubmitting(true);
    setAuthError('');

    try {
      const result = await login({
        username: currentForm.username,
        password: currentForm.password,
        role: activeRole,
      });

      if (result.success && result.session) {
        navigate(ROLE_CONFIGS[result.session.user.role].redirectPath, { replace: true });
      } else {
        setAuthError(result.error ?? 'Authentication failed. Please check your credentials.');
      }
    } catch {
      setAuthError('Unable to reach authentication service. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-viewport">
      <div className="auth-ambient-glow" aria-hidden="true" />

      <div className="auth-shell">
        {/* Left Authentication Column */}
        <section
          className="auth-panel"
          id={`login-panel-${activeRole}`}
          role="tabpanel"
          aria-labelledby={`role-tab-${activeRole}`}
        >
          <header className="auth-panel__header">
            <div className="brand-lockup">
              <div className="brand-lockup__mark" aria-hidden="true">
                <span />
              </div>
              <span className="brand-lockup__name">{BRAND_NAME}</span>
            </div>

            <RoleSelector
              selectedRole={activeRole}
              onSelectRole={handleRoleChange}
              disabled={isSubmitting}
            />
          </header>

          <div className="auth-panel__body">
            <div className="auth-heading-group" key={activeRole}>
              <h1 className="auth-title">{currentConfig.heading}</h1>
              <p className="auth-subtitle">{currentConfig.subtitle}</p>
            </div>

            {authError && (
              <div className="auth-error-banner" role="alert" aria-live="assertive">
                <AlertCircle size={16} strokeWidth={1.75} className="auth-error-banner__icon" />
                <span>{authError}</span>
              </div>
            )}

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              <div className="form-field">
                <label htmlFor={`${activeRole}-username`} className="form-label">
                  Username
                </label>
                <div className={`input-wrapper ${fieldErrors.username ? 'is-invalid' : ''}`}>
                  <User size={16} strokeWidth={1.6} className="input-wrapper__icon" aria-hidden="true" />
                  <input
                    id={`${activeRole}-username`}
                    name={`${activeRole}-username`}
                    type="text"
                    className="form-input form-input--with-icon"
                    placeholder={activeRole === 'analyst' ? 'Enter analyst username' : 'Enter owner username'}
                    value={currentForm.username}
                    onChange={(e) => updateField('username', e.target.value)}
                    autoComplete="username"
                    disabled={isSubmitting}
                    aria-invalid={Boolean(fieldErrors.username)}
                    aria-describedby={fieldErrors.username ? `${activeRole}-username-error` : undefined}
                  />
                </div>
                {fieldErrors.username && (
                  <p id={`${activeRole}-username-error`} className="field-error" role="alert">
                    {fieldErrors.username}
                  </p>
                )}
              </div>

              <div className="form-field">
                <div className="form-label-row">
                  <label htmlFor={`${activeRole}-password`} className="form-label">
                    Password
                  </label>
                  <button
                    type="button"
                    className="forgot-link"
                    onClick={() => setIsForgotOpen(true)}
                    disabled={isSubmitting}
                  >
                    Forgot password?
                  </button>
                </div>

                <div className={`input-wrapper ${fieldErrors.password ? 'is-invalid' : ''}`}>
                  <Lock size={16} strokeWidth={1.6} className="input-wrapper__icon" aria-hidden="true" />
                  <input
                    id={`${activeRole}-password`}
                    name={`${activeRole}-password`}
                    type={showPassword ? 'text' : 'password'}
                    className="form-input form-input--with-icon form-input--with-toggle"
                    placeholder="Enter your password"
                    value={currentForm.password}
                    onChange={(e) => updateField('password', e.target.value)}
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? `${activeRole}-password-error` : undefined}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={togglePasswordVisibility}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={isSubmitting}
                  >
                    {showPassword ? (
                      <EyeOff size={16} strokeWidth={1.6} aria-hidden="true" />
                    ) : (
                      <Eye size={16} strokeWidth={1.6} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id={`${activeRole}-password-error`} className="field-error" role="alert">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary btn-submit"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={17} className="spin" aria-hidden="true" />
                    <span>Authenticating...</span>
                  </>
                ) : (
                  <>
                    <span>{currentConfig.buttonText}</span>
                    <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          </div>

          <footer className="auth-panel__footer">
            <div className="security-note">
              <ShieldCheck size={14} strokeWidth={1.6} aria-hidden="true" />
              <span>
                {activeRole === 'analyst'
                  ? 'Full analytical workspace access · Session-scoped RBAC'
                  : 'Executive read-only access · Protected intelligence tier'}
              </span>
            </div>
          </footer>
        </section>

        {/* Right Visual Column */}
        <RightVisualPanel />
      </div>

      <ForgotPasswordModal
        isOpen={isForgotOpen}
        activeRole={activeRole}
        onClose={() => setIsForgotOpen(false)}
      />
    </main>
  );
}

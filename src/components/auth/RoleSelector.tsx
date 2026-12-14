import { useRef, type KeyboardEvent } from 'react';
import { ROLE_CONFIGS } from '../../config/roles';
import type { UserRole } from '../../types/auth';

interface RoleSelectorProps {
  selectedRole: UserRole;
  onSelectRole: (role: UserRole) => void;
  disabled?: boolean;
}

const ROLES: UserRole[] = ['analyst', 'owner'];

export function RoleSelector({ selectedRole, onSelectRole, disabled = false }: RoleSelectorProps) {
  const tabRefs = useRef<Record<UserRole, HTMLButtonElement | null>>({
    analyst: null,
    owner: null,
  });

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIndex = e.key === 'ArrowRight' ? (currentIndex + 1) % ROLES.length : (currentIndex - 1 + ROLES.length) % ROLES.length;
      const nextRole = ROLES[nextIndex];
      onSelectRole(nextRole);
      tabRefs.current[nextRole]?.focus();
    }
  };

  return (
    <div
      className="role-selector"
      role="tablist"
      aria-label="Authentication role"
      data-active-index={selectedRole === 'analyst' ? '0' : '1'}
    >
      <div
        className={`role-selector__indicator ${selectedRole === 'owner' ? 'role-selector__indicator--right' : ''}`}
        aria-hidden="true"
      />
      {ROLES.map((role, index) => {
        const isActive = selectedRole === role;
        return (
          <button
            key={role}
            ref={(el) => {
              tabRefs.current[role] = el;
            }}
            type="button"
            role="tab"
            id={`role-tab-${role}`}
            aria-selected={isActive}
            aria-controls={`login-panel-${role}`}
            tabIndex={isActive ? 0 : -1}
            disabled={disabled}
            className={`role-selector__tab ${isActive ? 'is-active' : ''}`}
            onClick={() => onSelectRole(role)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {ROLE_CONFIGS[role].label}
          </button>
        );
      })}
    </div>
  );
}

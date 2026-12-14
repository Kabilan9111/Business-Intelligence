import type { RoleUIConfig, UserRole } from '../types/auth';

export const BRAND_NAME = 'BUSINESS INTELLIGENCE';

export const ROLE_CONFIGS: Record<UserRole, RoleUIConfig> = {
  analyst: {
    role: 'analyst',
    label: 'DATA ANALYST',
    heading: 'Welcome, Data Analyst.',
    subtitle: 'Access your analytical workspace.',
    buttonText: 'Sign In as Data Analyst',
    redirectPath: '/analyst',
    readOnly: false,
    permissions: [
      'datasets:upload',
      'datasets:manage',
      'workflows:clean',
      'sql:execute',
      'reports:manage',
      'dashboards:configure',
      'insights:generate',
    ],
    permissionLabels: [
      'Upload datasets',
      'Manage datasets',
      'Perform data cleaning workflows',
      'Access SQL business analysis',
      'Manage analytical reports',
      'View and configure dashboards',
      'Generate business insights',
    ],
  },
  owner: {
    role: 'owner',
    label: 'OWNER',
    heading: 'Welcome, Business Owner.',
    subtitle: 'Access your business intelligence overview.',
    buttonText: 'Sign In as Owner',
    redirectPath: '/owner',
    readOnly: true,
    permissions: [
      'overview:view',
      'analytics:sales',
      'intelligence:customer',
      'products:explore',
      'analytics:operational',
      'retention:view',
      'recommendations:view',
      'reports:download',
    ],
    permissionLabels: [
      'View executive business overview',
      'Access sales analytics',
      'View customer intelligence',
      'Explore product performance',
      'View operational analytics',
      'Access customer retention insights',
      'View business recommendations',
      'Download permitted reports',
    ],
  },
};

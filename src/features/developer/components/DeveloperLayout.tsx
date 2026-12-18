import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { ReactNode } from 'react';

import Layout from '../../../components/Layout';
import LoadingSpinner from '../../../components/LoadingSpinner';
import { isActiveRoute } from '../../../utils/nav';

const TABS = [
  { name: 'Apps', href: '/developer', exact: true },
  { name: 'Service accounts', href: '/developer/service-accounts', exact: false },
];

/** The shared Layout with the developer heading and sub-navigation. */
const DeveloperLayout: React.FC<{
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}> = ({ title, description, actions, children }) => {
  const router = useRouter();
  // /developer/apps/[id] belongs to the Apps tab.
  const appsActive =
    router.pathname === '/developer' || router.pathname.startsWith('/developer/apps');
  return (
    <Layout title={`Developer · ${title} | FireBIM`}>
      <nav aria-label="Developer" className="border-b border-gray-200">
        <ul className="-mb-px flex space-x-6 overflow-x-auto">
          {TABS.map((tab) => {
            const active = tab.exact ? appsActive : isActiveRoute(router.pathname, tab.href, true);
            return (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  aria-current={active ? 'page' : undefined}
                  className={`${
                    active
                      ? 'border-orange-500 text-orange-600'
                      : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700'
                  } inline-flex border-b-2 px-1 py-3 text-sm font-medium whitespace-nowrap`}
                >
                  {tab.name}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-6 sm:flex sm:items-center">
        <div className="sm:flex-auto">
          <h1 className="text-2xl font-semibold text-gray-900">{title}</h1>
          {description && <p className="mt-2 text-sm text-gray-700">{description}</p>}
        </div>
        {actions && <div className="mt-4 flex gap-3 sm:mt-0 sm:ml-16 sm:flex-none">{actions}</div>}
      </div>
      <div className="mt-6 space-y-8">{children}</div>
    </Layout>
  );
};

export default DeveloperLayout;

export const DeveloperLoading: React.FC = () => (
  <Layout title="Loading... | FireBIM">
    <LoadingSpinner />
  </Layout>
);

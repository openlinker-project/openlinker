/**
 * Buyer Emails legacy routes (#3555, #4472)
 *
 * Buyer emails moved from Settings into Automations (#4472). The old addresses
 * redirect, so a bookmark or a link in an older email still lands on the email.
 *
 * @module app/routes
 */
import { Navigate, useParams, type RouteObject } from 'react-router-dom';
import type { ReactElement } from 'react';

function BuyerEmailEditorRedirect(): ReactElement {
  const { template } = useParams<{ template: string }>();
  return <Navigate to={template ? `/automations/emails/${encodeURIComponent(template)}` : '/automations'} replace />;
}

export const buyerEmailsLegacyRedirects: RouteObject[] = [
  { path: 'settings/buyer-emails', element: <Navigate to="/automations" replace /> },
  { path: 'settings/buyer-emails/:connectionId/:template', element: <BuyerEmailEditorRedirect /> },
];

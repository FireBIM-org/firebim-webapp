import type { components } from '../../types/api';

/** Types of the API's /developer and /admin/apps routes, from the generated src/types/api.ts. */
type Schemas = components['schemas'];

export type Scope = Schemas['Scope'];
export type ScopeTier = Scope['tier'];
export type Organization = Schemas['Organization'];
export type Owner = Schemas['UserOwner'] | Schemas['OrganizationOwner'];

export type AppCreate = Schemas['AppCreate'];
export type AppUpdate = Schemas['AppUpdate'];
export type AppCreated = Schemas['AppCreated'];
export type ApprovalRequest = Schemas['ApprovalRequest'];
export type ApproveRequest = Schemas['AppApproval'];
export type RejectRequest = Schemas['AppRejection'];

/** Includes the latest approval request's security contact and scope justifications. */
export type App = Schemas['App'];
export type AppStatus = App['status'];

export type Jwks = Schemas['Jwks'];
export type ServiceAccountCreate = Schemas['ServiceAccountCreate'];
export type ServiceAccount = Schemas['ServiceAccount'];
export type ServiceAccountCreated = Schemas['ServiceAccountCreated'];
/** A new client secret, shown once; the old one stops working at once. */
export type ClientSecret = Schemas['ClientSecret'];
export type AuthMethod = ServiceAccount['auth_method'];

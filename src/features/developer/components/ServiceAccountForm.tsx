import { zodResolver } from '@hookform/resolvers/zod';
import React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';

import type { Organization, Scope } from '@/api/generated/api.schemas';

import { serviceAccountFormSchema, type ServiceAccountFormValues } from '../schemas';
import { OwnerSelect, ScopePicker } from './ScopePicker';
import { Field, inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

export const JWKS_PLACEHOLDER =
  '{"keys": [{"kty": "RSA", "kid": "...", "use": "sig", "n": "...", "e": "AQAB"}]}';

/** Creates a service account: a confidential client that uses the client-credentials grant. */
export const ServiceAccountForm: React.FC<{
  scopes: readonly Scope[];
  organizations: readonly Organization[];
  onSubmit: (values: ServiceAccountFormValues) => Promise<unknown>;
  onCancel: () => void;
  isSubmitting?: boolean;
}> = ({ scopes, organizations, onSubmit, onCancel, isSubmitting = false }) => {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<ServiceAccountFormValues>({
    resolver: zodResolver(serviceAccountFormSchema),
    defaultValues: { name: '', owner: 'user', auth_method: 'client_secret', jwks: '', scopes: [] },
  });
  const method = useWatch({ control, name: 'auth_method' });

  return (
    <form
      onSubmit={handleSubmit(async (values) => {
        try {
          await onSubmit(values);
        } catch {
          // Shown by the global error toast; the form keeps its values.
        }
      })}
      className="space-y-6"
      noValidate
    >
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="Name" htmlFor="sa-name" error={errors.name?.message}>
          <input id="sa-name" className={inputClass} {...register('name')} />
        </Field>
        <Field label="Owner" htmlFor="sa-owner">
          <OwnerSelect
            id="sa-owner"
            organizations={organizations}
            hint="A personal account acts with your permissions and stops when you leave; an organization's account survives people leaving (use it for CI)."
            {...register('owner')}
          />
        </Field>
      </div>

      <fieldset>
        <legend className="text-sm font-medium text-gray-900">Authentication</legend>
        <div className="mt-2 space-y-2 text-sm">
          <label className="flex items-start gap-3">
            <input
              type="radio"
              value="client_secret"
              className="mt-0.5 h-4 w-4 border-gray-300 text-orange-600 focus:ring-orange-500"
              {...register('auth_method')}
            />
            <span>
              <span className="font-medium text-gray-900">Client secret</span>
              <span className="block text-gray-500">FireBIM generates a secret, shown once.</span>
            </span>
          </label>
          <label className="flex items-start gap-3">
            <input
              type="radio"
              value="private_key_jwt"
              className="mt-0.5 h-4 w-4 border-gray-300 text-orange-600 focus:ring-orange-500"
              {...register('auth_method')}
            />
            <span>
              <span className="font-medium text-gray-900">Key pair (private_key_jwt)</span>
              <span className="block text-gray-500">
                You keep the private key; FireBIM only gets the public key. Nothing secret is stored
                at FireBIM.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {method === 'private_key_jwt' && (
        <Field
          label="Public key (JWK or JWKS)"
          htmlFor="sa-jwks"
          hint="Paste the public key only. A key with private parts (d, p, q, ...) is refused."
          error={errors.jwks?.message}
        >
          <textarea
            id="sa-jwks"
            rows={5}
            className={`${inputClass} font-mono text-xs`}
            placeholder={JWKS_PLACEHOLDER}
            {...register('jwks')}
          />
        </Field>
      )}

      <Field label="Scopes" error={errors.scopes?.message}>
        <Controller
          control={control}
          name="scopes"
          render={({ field }) => (
            <ScopePicker
              idPrefix="sa-scope"
              scopes={scopes}
              value={field.value}
              onChange={field.onChange}
              openOnly
            />
          )}
        />
      </Field>

      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className={secondaryButtonClass}>
          Cancel
        </button>
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? 'Creating...' : 'Create service account'}
        </button>
      </div>
    </form>
  );
};

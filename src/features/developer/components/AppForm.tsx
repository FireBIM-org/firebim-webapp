import { zodResolver } from '@hookform/resolvers/zod';
import React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';

import type { Organization, Scope } from '@/api/generated/model';

import { appFormSchema, type AppFormValues } from '../schemas';
import { OwnerSelect, ScopePicker } from './ScopePicker';
import { Field, inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

interface AppFormProps {
  mode: 'create' | 'edit';
  defaultValues: AppFormValues;
  scopes: readonly Scope[];
  organizations: readonly Organization[];
  onSubmit: (values: AppFormValues) => void | Promise<unknown>;
  onCancel?: () => void;
  isSubmitting?: boolean;
}

/** Registers or edits a third-party app (an OAuth client). */
export const AppForm: React.FC<AppFormProps> = ({
  mode,
  defaultValues,
  scopes,
  organizations,
  onSubmit,
  onCancel,
  isSubmitting = false,
}) => {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<AppFormValues>({ resolver: zodResolver(appFormSchema), defaultValues });
  const clientType = useWatch({ control, name: 'client_type' });
  const prefix = `app-${mode}`;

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
        <Field label="Name" htmlFor={`${prefix}-name`} error={errors.name?.message}>
          <input id={`${prefix}-name`} className={inputClass} {...register('name')} />
        </Field>
        {mode === 'create' ? (
          <Field
            label="Owner"
            htmlFor={`${prefix}-owner`}
            hint="An organization keeps the app when people leave it."
          >
            <OwnerSelect
              id={`${prefix}-owner`}
              organizations={organizations}
              {...register('owner')}
            />
          </Field>
        ) : (
          <div />
        )}
      </div>

      <Field label="Description" htmlFor={`${prefix}-description`}>
        <textarea
          id={`${prefix}-description`}
          rows={2}
          className={inputClass}
          {...register('description')}
        />
      </Field>

      {mode === 'edit' ? (
        <div className="text-sm">
          <p className="font-medium text-gray-900">Client type</p>
          <p className="mt-1 text-gray-700">
            {defaultValues.client_type}{' '}
            <span className="text-gray-500">(fixed after registration)</span>
          </p>
        </div>
      ) : (
        <fieldset>
          <legend className="text-sm font-medium text-gray-900">Client type</legend>
          <div className="mt-2 space-y-2 text-sm">
            <label className="flex items-start gap-3">
              <input
                type="radio"
                value="public"
                className="mt-0.5 h-4 w-4 border-gray-300 text-orange-600 focus:ring-orange-500"
                {...register('client_type')}
              />
              <span>
                <span className="font-medium text-gray-900">Public</span>
                <span className="block text-gray-500">
                  Runs in a browser or on a desktop and cannot keep a secret (PKCE).
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input
                type="radio"
                value="confidential"
                className="mt-0.5 h-4 w-4 border-gray-300 text-orange-600 focus:ring-orange-500"
                {...register('client_type')}
              />
              <span>
                <span className="font-medium text-gray-900">Confidential</span>
                <span className="block text-gray-500">
                  Has a backend that keeps a client secret. Never put the secret in a browser or
                  desktop app.
                </span>
              </span>
            </label>
          </div>
        </fieldset>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Field
          label="Redirect URIs"
          htmlFor={`${prefix}-redirect`}
          hint="One per line, matched exactly. https, or http on localhost or 127.0.0.1 for an app on your own computer; http://127.0.0.1 without a port accepts any port."
          error={errors.redirect_uris?.message}
        >
          <textarea
            id={`${prefix}-redirect`}
            rows={3}
            className={`${inputClass} font-mono`}
            placeholder="https://app.example.com/callback"
            {...register('redirect_uris')}
          />
        </Field>
        <Field
          label="Web origins"
          htmlFor={`${prefix}-origins`}
          hint={
            clientType === 'public'
              ? 'If the browser calls the API: the origins of your redirect URIs (CORS).'
              : 'None: a confidential app calls the API from its server.'
          }
          error={errors.web_origins?.message}
        >
          <textarea
            id={`${prefix}-origins`}
            rows={3}
            className={`${inputClass} font-mono`}
            placeholder="https://app.example.com"
            {...register('web_origins')}
          />
        </Field>
        <Field
          label="Post-logout redirect URIs"
          htmlFor={`${prefix}-logout`}
          hint="Where the browser may return after signing out; the same rules as redirect URIs."
          error={errors.post_logout_redirect_uris?.message}
        >
          <textarea
            id={`${prefix}-logout`}
            rows={3}
            className={`${inputClass} font-mono`}
            placeholder="https://app.example.com/"
            {...register('post_logout_redirect_uris')}
          />
        </Field>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
          {...register('device_flow')}
        />
        <span>
          <span className="font-medium text-gray-900">Device flow</span>
          <span className="block text-gray-500">
            For command-line tools and devices without a browser (RFC 8628).
          </span>
        </span>
      </label>

      <Field label="Scopes" error={errors.scopes?.message}>
        <Controller
          control={control}
          name="scopes"
          render={({ field }) => (
            <ScopePicker
              idPrefix={`${prefix}-scope`}
              scopes={scopes}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
      </Field>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="Homepage" htmlFor={`${prefix}-homepage`} error={errors.homepage_url?.message}>
          <input
            id={`${prefix}-homepage`}
            className={inputClass}
            placeholder="https://"
            {...register('homepage_url')}
          />
        </Field>
        <Field
          label="Privacy policy"
          htmlFor={`${prefix}-privacy`}
          error={errors.privacy_policy_url?.message}
        >
          <input
            id={`${prefix}-privacy`}
            className={inputClass}
            placeholder="https://"
            {...register('privacy_policy_url')}
          />
        </Field>
        <Field label="Logo URL" htmlFor={`${prefix}-logo`} error={errors.logo_url?.message}>
          <input
            id={`${prefix}-logo`}
            className={inputClass}
            placeholder="https://"
            {...register('logo_url')}
          />
        </Field>
        <Field
          label="Support contact"
          htmlFor={`${prefix}-support`}
          error={errors.support_contact?.message}
        >
          <input
            id={`${prefix}-support`}
            className={inputClass}
            placeholder="support@example.com"
            {...register('support_contact')}
          />
        </Field>
      </div>

      <div className="flex justify-end gap-3">
        {onCancel && (
          <button type="button" onClick={onCancel} className={secondaryButtonClass}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? 'Saving...' : mode === 'create' ? 'Register app' : 'Save changes'}
        </button>
      </div>
    </form>
  );
};

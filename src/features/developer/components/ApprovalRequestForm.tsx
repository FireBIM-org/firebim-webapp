import { zodResolver } from '@hookform/resolvers/zod';
import React, { useMemo } from 'react';
import { useForm } from 'react-hook-form';

import type { App, ApprovalRequest } from '@/api/generated/api.schemas';

import { approvalFormSchema, toApprovalRequest, type ApprovalFormValues } from '../schemas';
import { Field, inputClass, primaryButtonClass } from './ui';

/**
 * The approval request: what "What approval involves" asks of a developer. A justification for
 * each approval-required scope the app asks for, the app's public pages and contacts, and the
 * API terms. An administrator reviews it by hand.
 */
export const ApprovalRequestForm: React.FC<{
  app: App;
  approvalScopes: readonly string[];
  onSubmit: (body: ApprovalRequest) => Promise<unknown>;
  isSubmitting?: boolean;
}> = ({ app, approvalScopes, onSubmit, isSubmitting = false }) => {
  const schema = useMemo(() => approvalFormSchema(approvalScopes), [approvalScopes]);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ApprovalFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      justifications: approvalScopes.map(() => ''),
      homepage_url: app.homepage_url ?? '',
      privacy_policy_url: app.privacy_policy_url ?? '',
      support_contact: app.support_contact ?? '',
      security_contact: '',
      accepts_terms: false,
    },
  });

  return (
    <form
      onSubmit={handleSubmit(async (values) => {
        try {
          await onSubmit(toApprovalRequest(values, approvalScopes));
        } catch {
          // Shown by the global error toast; the form keeps its values.
        }
      })}
      className="space-y-6"
      noValidate
    >
      {approvalScopes.length > 0 ? (
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            One sentence for each scope that needs approval: what the app does with it.
          </p>
          {approvalScopes.map((scope, index) => (
            <Field
              key={scope}
              label={scope}
              htmlFor={`justify-${index}`}
              error={errors.justifications?.[index]?.message}
            >
              <textarea
                id={`justify-${index}`}
                rows={2}
                className={inputClass}
                {...register(`justifications.${index}`)}
              />
            </Field>
          ))}
        </div>
      ) : (
        <p className="text-sm text-gray-700">
          The app asks for open scopes only. Approval lifts the user limit and removes the
          &ldquo;unverified&rdquo; warning from the consent screen.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="Homepage" htmlFor="approval-homepage" error={errors.homepage_url?.message}>
          <input id="approval-homepage" className={inputClass} {...register('homepage_url')} />
        </Field>
        <Field
          label="Privacy policy"
          htmlFor="approval-privacy"
          error={errors.privacy_policy_url?.message}
        >
          <input id="approval-privacy" className={inputClass} {...register('privacy_policy_url')} />
        </Field>
        <Field
          label="Support contact"
          htmlFor="approval-support"
          error={errors.support_contact?.message}
        >
          <input id="approval-support" className={inputClass} {...register('support_contact')} />
        </Field>
        <Field
          label="Security contact"
          htmlFor="approval-security"
          hint="Where FireBIM reports a security problem with the app."
          error={errors.security_contact?.message}
        >
          <input id="approval-security" className={inputClass} {...register('security_contact')} />
        </Field>
      </div>

      <div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
            {...register('accepts_terms')}
          />
          <span className="text-gray-900">
            I accept the FireBIM API terms on behalf of the app&apos;s owner.
          </span>
        </label>
        {errors.accepts_terms && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {errors.accepts_terms.message}
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? 'Sending...' : 'Request approval'}
        </button>
      </div>
    </form>
  );
};

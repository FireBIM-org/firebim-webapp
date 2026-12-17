import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { useState } from 'react';
import { toast } from 'react-toastify';

import { getIdsFilesByIdDownload, useGetIdsFilesById } from '@/api/generated/ids-files/ids-files';

import BackLink from '../../components/BackLink';
import FileInfo from '../../components/FileInfo';
import Layout from '../../components/Layout';
import LoadingSpinner from '../../components/LoadingSpinner';
import PrimaryButton from '../../components/PrimaryButton';
import { useRequireAuth } from '../../hooks/useRequireAuth';

export default function IdsFileDetail() {
  const router = useRouter();
  const { id } = router.query;
  const { user, isLoading: authLoading } = useRequireAuth();
  const [isDownloading, setIsDownloading] = useState(false);

  // Fetch IDS file details
  const {
    data: idsFile,
    isLoading: idsLoading,
    isError,
  } = useGetIdsFilesById(id as string, {
    query: { enabled: !!user && !!id },
  });

  const handleDownload = async () => {
    try {
      setIsDownloading(true);
      console.log(`Initiating download for IDS file: ${id}`);
      const blob = await getIdsFilesByIdDownload(id as string);

      // Determine the correct MIME type for IDS/XML files
      const mimeType = 'application/xml';

      // Create a URL for the blob
      const url = window.URL.createObjectURL(new Blob([blob], { type: mimeType }));

      // Create a temporary anchor element and trigger the download
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      // Add null check to prevent TypeScript error
      a.download = idsFile?.filename || `ids-${id}.ids`;

      // Need to append to the document
      document.body.appendChild(a);

      // Trigger the download
      a.click();

      // Clean up
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast.success('Download started');
    } catch (error) {
      console.error('Download error:', error);
      toast.error('Failed to download IDS file. Please try again.');
    } finally {
      setIsDownloading(false);
    }
  };

  if (authLoading || !user) {
    return (
      <Layout title="Loading... | FireBIM">
        <LoadingSpinner />
      </Layout>
    );
  }

  if (isError) {
    return (
      <Layout title="Error | FireBIM">
        <div className="overflow-hidden bg-white shadow sm:rounded-lg">
          <div className="px-4 py-5 sm:p-6">
            <h3 className="text-lg leading-6 font-medium text-gray-900">Error Loading IDS File</h3>
            <div className="mt-2 max-w-xl text-sm text-gray-500">
              <p>
                Could not load the IDS file details. It may have been deleted or you may not have
                permission to view it.
              </p>
            </div>
            <div className="mt-5">
              <Link
                href="/ids-files"
                className="inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 focus:outline-none"
              >
                Back to IDS Files
              </Link>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  if (idsLoading || !idsFile) {
    return (
      <Layout title="Loading IDS File... | FireBIM">
        <LoadingSpinner />
      </Layout>
    );
  }

  return (
    <Layout title={`IDS File: ${idsFile.filename} | FireBIM`}>
      <div className="mx-auto max-w-3xl">
        <div className="md:flex md:items-center md:justify-between">
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl leading-7 font-bold text-gray-900 sm:truncate sm:text-3xl">
              {idsFile.filename}
            </h2>
          </div>
          <div className="mt-4 flex flex-shrink-0 md:mt-0 md:ml-4">
            <PrimaryButton
              onClick={() => router.push(`/analysis?ids=${idsFile.id}`)}
              className="ml-3"
            >
              Use for Analysis
            </PrimaryButton>
            <button
              type="button"
              onClick={handleDownload}
              className="ml-3 inline-flex items-center rounded-md border border-transparent bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none"
              disabled={isDownloading}
            >
              {isDownloading ? 'Downloading...' : 'Download'}
            </button>
          </div>
        </div>

        <FileInfo
          title="IDS File Information"
          description="Details about your Information Delivery Specification file"
          fields={[
            { label: 'Filename', value: idsFile.filename },
            { label: 'File ID', value: idsFile.id },
            {
              label: 'Size',
              value:
                idsFile.size_bytes != null
                  ? `${Math.round(idsFile.size_bytes / 1024)} KB`
                  : 'Unknown',
            },
            {
              label: 'Uploaded',
              value: `${new Date(idsFile.created_at).toLocaleDateString()} ${new Date(idsFile.created_at).toLocaleTimeString()}`,
            },
          ]}
        />

        <div className="mt-8">
          <BackLink href="/ids-files">&larr; Back to IDS Files</BackLink>
        </div>
      </div>
    </Layout>
  );
}

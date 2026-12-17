import { IfcParser } from '@ifc-lite/parser';

import type { LexiconExecutionProfile } from '@/api/generated/model';

import { postIfcModels, postIfcModelsByIdDataPayload } from '@/api/generated/ifc-models/ifc-models';
import { getLexiconProfilesByProfileId } from '@/api/generated/lexicon/lexicon';

import { whileUserWaits } from '../lib/auth';
import { extractAndTransform } from './ifc-transformer';

export interface UploadOptions {
  onProgress?: (progress: number) => void;
  onSuccess?: () => void;
  onError?: (error: any) => void;
  profile?: LexiconExecutionProfile | any;
  profileId?: string;
}

/**
 * Parses the model in the browser, uploads the file, then its data. The user waits for the whole
 * sequence, which for a large model can outlast the idle window of the session: without
 * whileUserWaits the data upload would wait for the next mouse movement, with the model already
 * created on the server.
 */
export function handleIfcUpload(file: File, options: UploadOptions): Promise<void> {
  return whileUserWaits(uploadIfc(file, options));
}

async function uploadIfc(file: File, options: UploadOptions): Promise<void> {
  const { onProgress, onSuccess, onError } = options;
  let { profile, profileId } = options;

  try {
    onProgress?.(5);
    if (profileId && profileId !== 'full-hierarchy' && !profile) {
      const response = await getLexiconProfilesByProfileId(profileId);
      profile = response.profile_record.profile;
    }
    onProgress?.(10);
    const buffer = await file.arrayBuffer();
    const parser = new IfcParser();
    onProgress?.(20);
    const store = await parser.parseColumnar(buffer, {
      onProgress: (p) => {
        onProgress?.(20 + Math.round(p.percent * 0.4));
      },
    });

    onProgress?.(70);
    const model = await postIfcModels({ file });
    onProgress?.(85);

    const payload = extractAndTransform(store, profile);
    await postIfcModelsByIdDataPayload(model.id, payload);

    onProgress?.(100);
    onSuccess?.();
  } catch (error) {
    console.error('Upload error:', error);
    onError?.(error);
  }
}

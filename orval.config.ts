import { defineConfig } from 'orval';

/**
 * Names every operation after its method and path, so a name changes only when the API's URL
 * does: `GET /ifc-models/{id}/download` becomes `getIfcModelsByIdDownload`, and its hook
 * `useGetIfcModelsByIdDownload`. A path parameter becomes `By<Param>`.
 */
function operationName(_operation: unknown, route: string, verb: string): string {
  const words = route
    .split('/')
    .filter(Boolean)
    .flatMap((segment) => {
      // orval passes path parameters as `${id}`; the spec writes them as `{id}`.
      const param = segment.match(/^\$?\{(.+)\}$/);
      return param ? ['by', ...splitWords(param[1])] : splitWords(segment);
    });
  return [verb.toLowerCase(), ...words.map(capitalize)].join('');
}

function splitWords(text: string): string[] {
  return text.split(/[^A-Za-z0-9]+/).filter(Boolean);
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export default defineConfig({
  firebim: {
    input: { target: './openapi.json' },
    output: {
      // One file per API tag (admin.ts, rules.ts, …) with its calls and hooks; the schema types of every tag
      // in one shared file, api.schemas.ts (named after the target), since tags share them.
      mode: 'tags',
      target: './src/api/generated/api.ts',
      client: 'react-query',
      httpClient: 'axios',
      clean: true,
      // Path parameters are URL-encoded, so an id with a `/` or `?` stays one path segment.
      urlEncodeParameters: true,
      override: {
        mutator: { path: './src/api/http.ts', name: 'apiRequest' },
        operationName,
        query: { signal: true },
      },
    },
    hooks: { afterAllFilesWrite: 'oxfmt' },
  },
});

import type { OmcComplianceResult, OmcValidationResult } from 'loved-bridge/tables';
import superagent from 'superagent';
import config from './config.js';
import { isResponseError } from './type-guards.js';

interface OmcValidateResponse {
  results: OmcValidationResult[];
  failures: number[];
}

const queryParams = { skipLeaderboardCheck: 'true' };

export function isOmcConfigured(): boolean {
  return config.omcApiKey != null;
}

export function formatOmcError(error: unknown): string {
  if (isResponseError(error)) {
    const body = error.response?.body;
    const detail =
      body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    return `${error.status} ${error.message}${detail ? `: ${detail}` : ''}`.slice(0, 255);
  }

  if (error instanceof Error) {
    return error.message.slice(0, 255);
  }

  return 'OMC compliance check failed';
}

function post(url: string, body: string | object) {
  return superagent
    .agent()
    .set('X-Api-Key', config.omcApiKey!)
    .set('Content-Type', 'application/json')
    .post(`${config.omcApiUrl}${url}`)
    .query(queryParams)
    .send(body);
}

export async function validate(beatmapIds: number[]): Promise<OmcValidateResponse> {
  return (await post('/validate', beatmapIds)).body as OmcValidateResponse;
}

export async function validateMetadata(
  items: { artist: string; title: string; artist_unicode: string; title_unicode: string }[],
): Promise<OmcComplianceResult[]> {
  return (await post('/validate-metadata', items)).body as OmcComplianceResult[];
}

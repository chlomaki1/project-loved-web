import type { NominationComplianceCheck } from 'loved-bridge/tables';

export function hasComplianceWarnings(
  complianceCheck: NominationComplianceCheck | null | undefined,
): boolean {
  if (complianceCheck == null) {
    return false;
  }

  if (complianceCheck.error != null) {
    return true;
  }

  if (complianceCheck.set_level_result?.complianceStatusString !== 'OK') {
    return complianceCheck.set_level_result != null;
  }

  return (
    complianceCheck.beatmap_results?.some(
      (beatmapResult) => beatmapResult.result.complianceStatusString !== 'OK',
    ) ?? false
  );
}

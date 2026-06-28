import type {
  Beatmap,
  Nomination,
  OmcBeatmapComplianceResult,
  OmcComplianceResult,
  OmcValidationResult,
} from 'loved-bridge/tables';
import db from './db.js';
import { formatOmcError, isOmcConfigured, validate, validateMetadata } from './omc.js';

const VERSION_SEPARATOR = ' - ';
const FA_TRACKS_ONLY_NOTE = 'Doublecheck and ignore if track is FA.';
const KEY_COUNT_PREFIX = /^\s*(?:[\[(【{「『〈《]\s*)?(?:[1-9]|1[0-9]|20)[Kk](?=\s|[\])】}」』〉》]|$)(?:\s*[\])】}」』〉》])?\s*/;

function postProcessOmcResult<T extends OmcComplianceResult>(result: T): T {
  if (result.complianceFailureReasonString !== 'FA_TRACKS_ONLY') {
    return result;
  }

  return {
    ...result,
    complianceStatus: 1,
    complianceStatusString: 'POTENTIALLY_DISALLOWED',
    notes:
      result.notes == null || result.notes.trim() === ''
        ? FA_TRACKS_ONLY_NOTE
        : `${result.notes} ${FA_TRACKS_ONLY_NOTE}`,
  };
}

function parseVersionToMetadata(version: string): { artist: string; title: string } | null {
  const sanitized = version.replace(KEY_COUNT_PREFIX, '').trimStart();

  if (!sanitized.includes(VERSION_SEPARATOR)) {
    return null;
  }

  const split = (fromEnd: boolean) => {
    const index = fromEnd
      ? sanitized.lastIndexOf(VERSION_SEPARATOR)
      : sanitized.indexOf(VERSION_SEPARATOR);
    const artist = sanitized.slice(0, index).trim();
    const title = sanitized.slice(index + VERSION_SEPARATOR.length).trim();

    return artist && title.length >= 2 ? { artist, title } : null;
  };

  if (sanitized.split(VERSION_SEPARATOR).length > 2) {
    const last = split(true);
    if (last != null) {
      return last;
    }
  }

  return split(false);
}

function pickTopBeatmap(beatmaps: Beatmap[]): Beatmap | null {
  if (beatmaps.length === 0) {
    return null;
  }

  return beatmaps.reduce((top, beatmap) =>
    beatmap.star_rating > top.star_rating ||
    (beatmap.star_rating === top.star_rating && beatmap.id > top.id)
      ? beatmap
      : top,
  );
}

async function upsertComplianceCheck(
  nominationId: number,
  fields: {
    error: string | null;
    set_level_result: OmcValidationResult | null;
    beatmap_results: OmcBeatmapComplianceResult[] | null;
  },
): Promise<void> {
  await db.query(
    `
      INSERT INTO nomination_compliance_checks
        (nomination_id, checked_at, error, set_level_result, beatmap_results)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        checked_at = VALUES(checked_at),
        error = VALUES(error),
        set_level_result = VALUES(set_level_result),
        beatmap_results = VALUES(beatmap_results)
    `,
    [
      nominationId,
      new Date(),
      fields.error,
      fields.set_level_result == null ? null : JSON.stringify(fields.set_level_result),
      fields.beatmap_results == null ? null : JSON.stringify(fields.beatmap_results),
    ],
  );
}

export async function runNominationComplianceCheck(nominationId: number): Promise<void> {
  if (!isOmcConfigured()) {
    return;
  }

  const nomination = await db.queryOne<
    Pick<Nomination, 'beatmapset_id' | 'game_mode' | 'round_id'>
  >(
    `
      SELECT beatmapset_id, game_mode, round_id
      FROM nominations
      WHERE id = ?
    `,
    [nominationId],
  );

  if (nomination == null || nomination.round_id == null) {
    return;
  }

  try {
    const beatmaps = await db.query<Beatmap>(
      `
        SELECT beatmaps.*
        FROM beatmaps
        LEFT JOIN nomination_excluded_beatmaps
          ON beatmaps.id = nomination_excluded_beatmaps.beatmap_id
            AND nomination_excluded_beatmaps.nomination_id = ?
        WHERE beatmaps.beatmapset_id = ?
          AND beatmaps.game_mode = ?
          AND beatmaps.deleted_at IS NULL
          AND nomination_excluded_beatmaps.beatmap_id IS NULL
      `,
      [nominationId, nomination.beatmapset_id, nomination.game_mode],
    );

    let setLevelResult: OmcValidationResult | null = null;
    const topBeatmap = pickTopBeatmap(beatmaps);

    if (topBeatmap != null) {
      const { results, failures } = await validate([topBeatmap.id]);

      if (failures.includes(topBeatmap.id)) {
        throw new Error(`Beatmap ${topBeatmap.id} failed OMC processing`);
      }

      setLevelResult =
        results[0] == null ? null : postProcessOmcResult(results[0]);
    }

    const parsedByKey = new Map<string, { artist: string; title: string }>();
    const parsedBeatmaps: { beatmap: Beatmap; artist: string; title: string }[] = [];

    for (const beatmap of beatmaps) {
      const metadata = parseVersionToMetadata(beatmap.version);

      if (metadata == null) {
        continue;
      }

      parsedBeatmaps.push({ beatmap, ...metadata });
      parsedByKey.set(`${metadata.artist}\0${metadata.title}`, metadata);
    }

    const metadataItems = [...parsedByKey.values()].map(({ artist, title }) => ({
      artist,
      title,
      artist_unicode: artist,
      title_unicode: title,
    }));
    const metadataResults =
      metadataItems.length === 0 ? [] : await validateMetadata(metadataItems);

    const resultByKey = new Map(
      metadataItems.map((item, index) => [
        `${item.artist}\0${item.title}`,
        postProcessOmcResult(metadataResults[index]),
      ]),
    );

    const beatmapResults = parsedBeatmaps.flatMap(({ beatmap, artist, title }) => {
      const result = resultByKey.get(`${artist}\0${title}`);

      return result == null
        ? []
        : [{ beatmap_id: beatmap.id, version: beatmap.version, artist, title, result }];
    });

    await upsertComplianceCheck(nominationId, {
      error: null,
      set_level_result: setLevelResult,
      beatmap_results: beatmapResults.length === 0 ? null : beatmapResults,
    });
  } catch (error) {
    console.error('[OMC compliance]', nominationId, formatOmcError(error), error);

    await upsertComplianceCheck(nominationId, {
      error: formatOmcError(error),
      set_level_result: null,
      beatmap_results: null,
    });
  }
}

export async function runBeatmapsetComplianceChecks(beatmapsetId: number): Promise<void> {
  if (!isOmcConfigured()) {
    return;
  }

  const nominations = await db.query<Pick<Nomination, 'id'>>(
    `
      SELECT id
      FROM nominations
      WHERE beatmapset_id = ?
        AND round_id IS NOT NULL
    `,
    [beatmapsetId],
  );

  for (const { id } of nominations) {
    await runNominationComplianceCheck(id);
  }
}

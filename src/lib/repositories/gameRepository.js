import { games, performanceProfiles, graphicsSettings, gameGroups, youtubeLinks, submissions } from '$lib/db/schema'
import { desc, eq, sql, inArray, and, or } from 'drizzle-orm'
import { pickCanonicalTitleId, hasIndexableData } from '$lib/seo'
import { isSwitch2Id, ownGroupId } from '$lib/platform'

/**
 * Find a single game by ID
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {string} titleId - Game title ID
 * @returns {Promise<Object|null>}
 */
export async function findGameById (db, titleId) {
	const result = await db.query.games.findFirst({
		where: eq(games.id, titleId)
	})

	return result || null
}

/**
 * Get detailed game information including performance history
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {string} titleId - Game title ID
 * @returns {Promise<Object|null>}
 */
export async function getGameDetails (db, titleId) {
	const game = await db.query.games.findFirst({
		where: eq(games.id, titleId)
	})

	if (!game) {
		return null
	}

	// The group a Switch 2 edition is filed under is never the Switch game's, even
	// where a group file lists both (see ownGroupId)
	const groupId = ownGroupId(game.id, game.groupId)

	// The page lists every title sharing this game's name as a sibling, so the
	// data has to follow the same rule. Data is stored per group ID, and a
	// regional release or re-release can land in a different group than the
	// title that has the profiles: its artwork (stored on the title) loaded
	// while its performance data (stored on the group) came up empty
	const allTitlesInGroup = await db.query.games.findMany({
		where: and(
			or(eq(games.groupId, groupId), sql`${games.names}[1] = ${game.names[0]}`),
			// A Switch 2 edition shares its name with the Switch game, but is not a
			// sibling of it: merging them showed one's graphics on the other's page
			isSwitch2Id(game.id) ? sql`${games.id} LIKE '04%'` : sql`${games.id} NOT LIKE '04%'`
		),
		columns: { id: true, names: true, regions: true, groupId: true }
	})
	// Profiles are filed under the folder they were contributed in, which is a
	// title's own base ID (its first 13 characters + '000'). Putting titles
	// into a custom group moves games.group_id but not those folders, so the
	// data of a grouped title stays under its old base ID and a lookup by the
	// new group ID finds nothing
	const baseId = (/** @type {string} */ id) => id.substring(0, 13) + '000'
	const groupIds = [...new Set([
		groupId,
		...allTitlesInGroup.flatMap(t => [ownGroupId(t.id, t.groupId), baseId(t.id)]).filter(Boolean)
	])]

	const [groupInfo, siblingProfiles, siblingGraphics, siblingLinks, pendingSubmissions] = await Promise.all([
		db.query.gameGroups.findFirst({ where: eq(gameGroups.id, groupId) }),
		db.query.performanceProfiles.findMany({
			where: and(inArray(performanceProfiles.groupId, groupIds), eq(performanceProfiles.status, 'approved'))
		}),
		db.query.graphicsSettings.findMany({
			where: and(inArray(graphicsSettings.groupId, groupIds), eq(graphicsSettings.status, 'approved'))
		}),
		db.query.youtubeLinks.findMany({
			where: and(inArray(youtubeLinks.groupId, groupIds), eq(youtubeLinks.status, 'approved'))
		}),
		db.select().from(submissions).where(
			and(inArray(submissions.groupId, groupIds), eq(submissions.status, 'pending'))
		)
	])

	// Where a version exists in more than one group, this title's own group wins
	const ownFirst = (/** @type {any} */ a, /** @type {any} */ b) => Number(b.groupId === groupId) - Number(a.groupId === groupId)
	const seenVersions = new Set()
	const allPerformanceProfiles = [...siblingProfiles].sort(ownFirst).filter(p => {
		const key = `${p.gameVersion}|${p.suffix ?? ''}`
		if (seenVersions.has(key)) return false
		seenVersions.add(key)
		return true
	})
	const graphics = [...siblingGraphics].sort(ownFirst)[0] ?? null
	const seenLinks = new Set()
	const links = [...siblingLinks].sort(ownFirst).filter(l => !seenLinks.has(l.url) && seenLinks.add(l.url))

	// Sort profiles by semantic version
	allPerformanceProfiles.sort((a, b) => {
		const partsA = a.gameVersion.split('.').map(part => parseInt(part, 10) || 0)
		const partsB = b.gameVersion.split('.').map(part => parseInt(part, 10) || 0)
		const len = Math.max(partsA.length, partsB.length)

		for (let i = 0; i < len; i++) {
			const numA = partsA[i] || 0
			const numB = partsB[i] || 0
			if (numB !== numA) {
				return numB - numA
			}
		}
		return 0
	})

	// Flatten pending performance submissions into profile-shaped objects
	const pendingProfiles = pendingSubmissions
		.filter(s => s.type === 'performance' && Array.isArray(s.data))
		.flatMap(s => s.data.map(profile => ({
			id: `pending-${s.id}-${profile.gameVersion}`,
			gameVersion: profile.gameVersion,
			suffix: profile.suffix || '',
			profiles: profile.profiles || {},
			contributor: profile.contributor || [],
			sourcePrUrl: null,
			lastUpdated: s.createdAt,
			isPending: true
		})))

	const latestProfile = allPerformanceProfiles[0] || null

	const gameData = {
		...game,
		groupId,
		graphics: graphics || null,
		performanceHistory: [
			...allPerformanceProfiles.map(p => ({
				id: p.id,
				gameVersion: p.gameVersion,
				suffix: p.suffix || '',
				profiles: p.profiles,
				contributor: p.contributor,
				sourcePrUrl: p.sourcePrUrl,
				lastUpdated: p.lastUpdated
			})),
			...pendingProfiles
		],
		contributor: latestProfile?.contributor,
		sourcePrUrl: latestProfile?.sourcePrUrl,
		seo: {
			canonicalTitleId: pickCanonicalTitleId(allTitlesInGroup, groupId, game.id),
			// Approved data only: a pending submission is unreviewed
			indexable: hasIndexableData({ profiles: allPerformanceProfiles, graphics, videoCount: links.length })
		}
	}

	return {
		game: gameData,
		allTitlesInGroup: allTitlesInGroup.map((t) => ({
			id: t.id,
			name: t.names[0],
			regions: t.regions
		})),
		youtubeLinks: links,
		youtubeContributors: groupInfo?.youtubeContributors || []
	}
}

/**
 * Get game IDs and last updated for sitemap generation
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {number} [limit=45000] - Maximum number of games
 * @returns {Promise<Array<{id: string, lastUpdated: Date|null}>>}
 */
export async function getGameIdsForSitemap (db, limit = 45000) {
	// One row per game, not per title: the US release, or the lowest ID, as
	// pickCanonicalTitleId chooses. And only games with something to show, the
	// same test the page applies before it allows itself to be indexed
	const rows = await db.execute(sql`
		WITH has_data AS (
			SELECT group_id FROM active_performance_data
			WHERE status = 'approved' AND (
				profiles->'docked'->>'target_fps' IS NOT NULL OR profiles->'docked'->>'resolution_type' IS NOT NULL OR
				profiles->'handheld'->>'target_fps' IS NOT NULL OR profiles->'handheld'->>'resolution_type' IS NOT NULL
			)
			UNION SELECT group_id FROM active_graphics_settings WHERE status = 'approved' AND settings <> '{}'::jsonb
			UNION SELECT group_id FROM active_youtube_links WHERE status = 'approved'
		), canonical AS (
			SELECT DISTINCT ON (g.group_id) g.id, g.last_updated
			FROM active_games g
			WHERE g.group_id IN (SELECT group_id FROM has_data)
				-- data filed before titles were grouped stays under a member's base ID
				OR substring(g.id, 1, 13) || '000' IN (SELECT group_id FROM has_data)
			ORDER BY g.group_id, (COALESCE(g.regions, ARRAY[]::text[]) @> ARRAY['US']) DESC, g.id
		)
		SELECT id, last_updated AS "lastUpdated" FROM canonical ORDER BY last_updated DESC LIMIT ${limit}
	`)
	return /** @type {Array<{ id: string, lastUpdated: Date | null }>} */ (/** @type {any} */ (rows))
}

/**
 * Get game with performance data for OG image generation
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {string} gameId - Game ID
 * @returns {Promise<{game: Object, performance: Object|null, graphics: Object|null}|null>}
 */
export async function getGameWithPerformanceForOg (db, gameId) {
	const game = await db.query.games.findFirst({ where: eq(games.id, gameId) })
	if (!game) return null

	const groupId = ownGroupId(game.id, game.groupId)
	const [allProfiles, graphics] = await Promise.all([
		db.query.performanceProfiles.findMany({
			where: and(eq(performanceProfiles.groupId, groupId), eq(performanceProfiles.status, 'approved'))
		}),
		db.query.graphicsSettings.findFirst({
			where: and(eq(graphicsSettings.groupId, groupId), eq(graphicsSettings.status, 'approved'))
		})
	])

	// Sort profiles by semantic version
	allProfiles.sort((a, b) => {
		const partsA = a.gameVersion.split('.').map(part => parseInt(part, 10) || 0)
		const partsB = b.gameVersion.split('.').map(part => parseInt(part, 10) || 0)
		const len = Math.max(partsA.length, partsB.length)

		for (let i = 0; i < len; i++) {
			const numA = partsA[i] || 0
			const numB = partsB[i] || 0
			if (numB !== numA) {
				return numB - numA
			}
		}
		return 0
	})

	const perf = allProfiles[0] || null

	return { game, performance: perf, graphics: graphics || null }
}

/**
 * Get favorited games with performance data
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {string[]} gameIds - Array of game IDs
 * @returns {Promise<Array>}
 */
export async function getFavoriteGamesWithPerformance (db, gameIds) {
	if (!gameIds || gameIds.length === 0) return []

	const latestProfileSubquery = db.$with('latest_profile').as(
		db.selectDistinctOn([performanceProfiles.groupId], {
			groupId: performanceProfiles.groupId,
			profiles: performanceProfiles.profiles
		}).from(performanceProfiles).orderBy(performanceProfiles.groupId, desc(performanceProfiles.gameVersion))
	)

	return await db.with(latestProfileSubquery)
		.select({
			id: games.id,
			groupId: games.groupId,
			names: games.names,
			regions: games.regions,
			iconUrl: games.iconUrl,
			publisher: games.publisher,
			performance: sql`
                jsonb_build_object(
                    'docked', jsonb_build_object(
                        'target_fps', 
                        COALESCE(
                            (${latestProfileSubquery.profiles}->'docked'->>'target_fps'), 
                            (${graphicsSettings.settings}->'docked'->'framerate'->>'targetFps'),
                            (${graphicsSettings.settings}->'docked'->'framerate'->>'lockType')
                        )
                    ),
                    'handheld', jsonb_build_object(
                        'target_fps', 
                        COALESCE(
                            (${latestProfileSubquery.profiles}->'handheld'->>'target_fps'), 
                            (${graphicsSettings.settings}->'handheld'->'framerate'->>'targetFps'),
                            (${graphicsSettings.settings}->'handheld'->'framerate'->>'lockType')
                        )
                    )
                )
            `
		})
		.from(games)
		.leftJoin(latestProfileSubquery, eq(games.groupId, latestProfileSubquery.groupId))
		.leftJoin(graphicsSettings, eq(games.groupId, graphicsSettings.groupId))
		.where(inArray(games.id, gameIds))
}

/**
 * Get games for a list of group IDs (for profile contributions display)
 * @param {import('$lib/database/types').DatabaseAdapter} db
 * @param {string[]} groupIds
 * @returns {Promise<Array>}
 */
export async function getGamesForGroups (db, groupIds) {
	if (!groupIds || groupIds.length === 0) return []

	return await db.selectDistinctOn([games.groupId], {
		id: games.id,
		groupId: games.groupId,
		names: games.names,
		regions: games.regions,
		iconUrl: games.iconUrl
	}).from(games).where(inArray(games.groupId, groupIds))
}
